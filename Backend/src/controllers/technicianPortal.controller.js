import mongoose from 'mongoose';
import Sale from '../models/Sale.js';
import Counter from '../models/Counter.js';
import Company from '../models/Company.js';
import Notification from '../models/Notification.js';
import PayrollSettlement from '../models/PayrollSettlement.js';
import TechnicianDiagnosis from '../models/TechnicianDiagnosis.js';
import { resolveTechnicianContext } from '../lib/technicianAccess.js';
import { TECHNICIAN_CHECKLIST, normalizeChecklist, ratingLabel } from '../lib/technicianChecklist.js';
import { generateTechnicianReport } from '../lib/technicianReport.js';
import { findCurrentPayrollPeriod } from './payroll.controller.js';
import { generateSettlementPdf } from './payroll.controller.js';
import { DiagnosisProviderError } from '../lib/diagnosis/openaiClient.js';
import { buildDiagnosisPdf } from '../lib/customerDiagnosisPdf.js';
import { publish } from '../lib/live.js';
import { logger } from '../lib/logger.js';

function companyMatch(ctx) {
  const ids = [...new Set([ctx.dataCompanyId, ctx.sessionCompany?._id].filter(Boolean).map((id) => String(id)))];
  return { $in: ids };
}

function normalizePlate(value) {
  return String(value || '').trim().toUpperCase().replace(/\s+/g, '').replace(/[^A-Z0-9-]/g, '');
}

async function nextSaleNumber(companyId) {
  const counter = await Counter.findOneAndUpdate(
    { companyId },
    { $inc: { saleSeq: 1 } },
    { new: true, upsert: true, setDefaultsOnInsert: true }
  );
  return counter.saleSeq;
}

async function alignDraftChecklist(diagnosis) {
  if (!diagnosis || diagnosis.status !== 'draft') return diagnosis;
  const merged = normalizeChecklist(diagnosis.sections);
  const before = (diagnosis.sections || []).map((section) => section.id).join('|');
  const after = merged.map((section) => section.id).join('|');
  if (before === after) return diagnosis;
  diagnosis.sections = merged;
  diagnosis.markModified('sections');
  await diagnosis.save();
  return diagnosis;
}

async function contextOf(req, res) {
  const ctx = await resolveTechnicianContext(req.company?.id, req.technician?.username, req.technician?.name);
  if (!ctx) {
    res.status(401).json({ error: 'El acceso del técnico ya no está activo' });
    return null;
  }
  return ctx;
}

function publicDiagnosis(doc, options = {}) {
  if (!doc) return null;
  const row = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: row._id,
    saleId: row.saleId,
    plate: row.plate || '',
    technicianName: row.technicianName || '',
    mileage: row.mileage,
    sections: row.sections || [],
    generalNote: row.generalNote || '',
    status: row.status,
    report: options.omitReport ? null : (row.report?.generatedAt ? row.report : null),
    reviewNote: row.reviewNote || '',
    submittedAt: row.submittedAt || null,
    publishedAt: row.publishedAt || null,
    updatedAt: row.updatedAt || null
  };
}

async function pendingCount(companyId) {
  return TechnicianDiagnosis.countDocuments({ companyId, status: 'submitted' });
}

async function broadcastPending(companyId) {
  const pending = await pendingCount(companyId);
  const id = String(companyId);
  const ids = new Set([id]);
  const keys = mongoose.Types.ObjectId.isValid(id) ? [id, new mongoose.Types.ObjectId(id)] : [id];
  const related = await Company.find({
    $or: [
      { _id: { $in: keys } },
      { sharedDatabaseId: { $in: keys } },
      { 'sharedDatabaseConfig.sharedFrom.companyId': { $in: keys } },
      { 'sharedDatabaseConfig.sharedWith.companyId': { $in: keys } }
    ]
  }).select('_id sharedDatabaseId sharedDatabaseConfig.sharedFrom.companyId sharedDatabaseConfig.sharedWith.companyId').lean();
  for (const company of related) {
    ids.add(String(company._id));
    if (company.sharedDatabaseId) ids.add(String(company.sharedDatabaseId));
    if (company.sharedDatabaseConfig?.sharedFrom?.companyId) {
      ids.add(String(company.sharedDatabaseConfig.sharedFrom.companyId));
    }
    for (const share of company.sharedDatabaseConfig?.sharedWith || []) {
      if (share?.companyId) ids.add(String(share.companyId));
    }
  }
  await Promise.all([...ids].map((target) => publish(target, 'diagnosis.pending', { pending })));
  return pending;
}

async function notifyDiagnosisSubmitted(diagnosis) {
  const notification = await Notification.create({
    companyId: diagnosis.companyId,
    type: 'diagnosis.submitted',
    data: {
      diagnosisId: String(diagnosis._id),
      plate: diagnosis.plate || '',
      technicianName: diagnosis.technicianName || '',
      mileage: diagnosis.mileage ?? null
    }
  });
  await publish(String(diagnosis.companyId), 'notification', {
    id: String(notification._id),
    type: notification.type,
    data: notification.data,
    createdAt: notification.createdAt
  });
  await broadcastPending(diagnosis.companyId);
}

function sendDiagnosisPdf(res, pdf, diagnosis) {
  const plate = diagnosis.plate || 'vehiculo';
  const km = Number.isFinite(Number(diagnosis.mileage)) ? `${Number(diagnosis.mileage)}km` : 'sin-km';
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="diagnostico-${plate}-${km}.pdf"`);
  res.setHeader('Content-Length', pdf.length);
  res.setHeader('Cache-Control', 'no-store');
  res.send(pdf);
}

async function renderDiagnosisPdf(diagnosis, companyName) {
  return buildDiagnosisPdf({
    companyName,
    plate: diagnosis.plate,
    mileage: diagnosis.mileage,
    publishedAt: diagnosis.publishedAt || diagnosis.submittedAt,
    technicianName: diagnosis.technicianName,
    report: diagnosis.report,
    sections: diagnosis.sections,
    generalNote: diagnosis.generalNote
  });
}

export const technicianMe = async (req, res) => {
  const ctx = await contextOf(req, res);
  if (!ctx) return;
  res.json({
    technician: { name: ctx.technicianName, username: ctx.username },
    company: { id: ctx.sessionCompany._id, name: ctx.sessionCompany.name || '' }
  });
};

export const createSaleByPlate = async (req, res) => {
  const ctx = await contextOf(req, res);
  if (!ctx) return;
  const plate = normalizePlate(req.body?.plate);
  if (!plate) return res.status(400).json({ error: 'Escribe la placa' });

  const existing = await Sale.findOne({
    companyId: companyMatch(ctx),
    status: 'draft',
    'vehicle.plate': plate
  }).select('_id number vehicle.plate').lean();
  if (existing) {
    return res.status(409).json({
      error: `La placa ${plate} ya tiene una orden abierta.`,
      saleId: existing._id
    });
  }

  const companyId = ctx.sessionCompany._id;
  const saleNumber = await nextSaleNumber(companyId);
  const sale = await Sale.create({
    companyId,
    status: 'draft',
    items: [],
    number: saleNumber,
    name: `Venta · ${plate}`,
    technician: ctx.technicianName,
    initialTechnician: ctx.technicianName,
    technicianAssignedAt: new Date(),
    vehicle: { plate }
  });

  try { await publish(companyId, 'sale:started', { id: sale._id }); } catch {}
  logger.info('[technician] Orden creada con placa', {
    saleId: String(sale._id),
    companyId: String(companyId),
    plate,
    technician: ctx.technicianName
  });

  res.status(201).json({
    sale: {
      id: sale._id,
      number: sale.number || null,
      plate,
      technician: ctx.technicianName
    }
  });
};

export const listOpenSales = async (req, res) => {
  const ctx = await contextOf(req, res);
  if (!ctx) return;
  const sales = await Sale.find({ companyId: companyMatch(ctx), status: 'draft' })
    .select('number name customer vehicle createdAt technician')
    .sort({ createdAt: -1 })
    .lean();
  const diagnoses = await TechnicianDiagnosis.find({
    companyId: companyMatch(ctx),
    saleId: { $in: sales.map((sale) => sale._id) }
  }).select('saleId status report.generatedAt').lean();
  const bySale = new Map(diagnoses.map((row) => [String(row.saleId), row]));
  res.json({
    sales: sales.map((sale) => {
      const diagnosis = bySale.get(String(sale._id));
      const status = diagnosis?.status || '';
      const progress = status === 'submitted' || status === 'published' ? 'done' : (status === 'draft' ? 'draft' : 'none');
      return {
        id: sale._id,
        number: sale.number || null,
        plate: sale.vehicle?.plate || 'SIN PLACA',
        customer: sale.customer?.name || '',
        vehicle: [sale.vehicle?.brand, sale.vehicle?.line].filter(Boolean).join(' '),
        mileage: sale.vehicle?.mileage || null,
        createdAt: sale.createdAt,
        diagnosisStatus: status,
        progress
      };
    })
  });
};

export const getChecklist = (_req, res) => {
  res.json({
    provisional: true,
    sections: TECHNICIAN_CHECKLIST
  });
};

export const getDiagnosis = async (req, res) => {
  const ctx = await contextOf(req, res);
  if (!ctx) return;
  const saleId = String(req.query.saleId || '');
  if (!mongoose.Types.ObjectId.isValid(saleId)) return res.status(400).json({ error: 'Venta inválida' });
  const sale = await Sale.findOne({ _id: saleId, companyId: companyMatch(ctx), status: 'draft' })
    .select('number vehicle customer')
    .lean();
  if (!sale) return res.status(404).json({ error: 'La venta no está abierta' });
  const diagnosis = await alignDraftChecklist(
    await TechnicianDiagnosis.findOne({ companyId: companyMatch(ctx), saleId })
  );
  res.json({
    sale: {
      id: sale._id,
      number: sale.number || null,
      plate: sale.vehicle?.plate || '',
      customer: sale.customer?.name || '',
      vehicle: [sale.vehicle?.brand, sale.vehicle?.line, sale.vehicle?.year].filter(Boolean).join(' '),
      mileage: sale.vehicle?.mileage || null
    },
    checklist: TECHNICIAN_CHECKLIST,
    diagnosis: publicDiagnosis(diagnosis)
  });
};

export const saveDiagnosis = async (req, res) => {
  const ctx = await contextOf(req, res);
  if (!ctx) return;
  const saleId = String(req.body?.saleId || '');
  if (!mongoose.Types.ObjectId.isValid(saleId)) return res.status(400).json({ error: 'Venta inválida' });
  const sale = await Sale.findOne({ _id: saleId, companyId: companyMatch(ctx), status: 'draft' });
  if (!sale) return res.status(404).json({ error: 'La venta no está abierta' });

  const existing = await TechnicianDiagnosis.findOne({ companyId: companyMatch(ctx), saleId });
  if (existing && existing.status !== 'draft') {
    return res.status(409).json({ error: 'Esta planilla ya fue enviada. La empresa debe devolverla para editarla.' });
  }

  const sections = normalizeChecklist(req.body?.sections);
  const mileage = req.body?.mileage === '' || req.body?.mileage == null ? null : Number(req.body.mileage);
  if (mileage != null && (!Number.isFinite(mileage) || mileage < 0)) {
    return res.status(400).json({ error: 'Kilometraje inválido' });
  }
  const submit = req.body?.submit === true;
  if (submit && !sections.some((section) => section.rating)) {
    return res.status(400).json({ error: 'Marca al menos un apartado antes de enviar' });
  }
  const generalNote = String(req.body?.generalNote || '').trim().slice(0, 1000);
  const sectionsChanged = existing && JSON.stringify(existing.sections || []) !== JSON.stringify(sections);
  const mileageChanged = existing && Number(existing.mileage) !== Number(mileage);
  const noteChanged = existing && String(existing.generalNote || '') !== generalNote;

  const diagnosis = existing || new TechnicianDiagnosis({
    companyId: ctx.dataCompanyId,
    saleId,
    plate: sale.vehicle?.plate || ''
  });
  diagnosis.plate = sale.vehicle?.plate || '';
  diagnosis.technicianName = ctx.technicianName;
  diagnosis.mileage = mileage;
  diagnosis.sections = sections;
  diagnosis.generalNote = generalNote;
  diagnosis.reviewNote = '';
  if (!submit && (sectionsChanged || mileageChanged || noteChanged)) {
    diagnosis.report = { headline: '', vehicleLine: '', sections: [], summary: '', recommendations: [], generatedAt: null };
  }
  diagnosis.status = 'draft';
  await diagnosis.save();
  if (mileage != null) {
    sale.vehicle = sale.vehicle || {};
    sale.vehicle.mileage = mileage;
    sale.markModified('vehicle');
    await sale.save();
  }
  if (submit) {
    diagnosis.status = 'submitted';
    diagnosis.submittedAt = new Date();
    await diagnosis.save();
    res.json({ sent: true, diagnosis: publicDiagnosis(diagnosis, { omitReport: true }) });
    const reportInput = {
      plate: diagnosis.plate,
      mileage: diagnosis.mileage,
      customerName: sale.customer?.name || '',
      vehicle: [sale.vehicle?.brand, sale.vehicle?.line, sale.vehicle?.year].filter(Boolean).join(' '),
      sections: diagnosis.sections,
      generalNote: diagnosis.generalNote || ''
    };
    const pendingDiagnosis = diagnosis;
    setImmediate(() => {
      generateTechnicianReport(reportInput)
        .then(async (report) => {
          pendingDiagnosis.report = report;
          await pendingDiagnosis.save();
          await notifyDiagnosisSubmitted(pendingDiagnosis);
        })
        .catch((err) => {
          logger.error('technician.report.error', { error: err?.message });
        });
    });
    return;
  }

  res.json({ diagnosis: publicDiagnosis(diagnosis) });
};

export const createReport = async (req, res) => {
  const ctx = await contextOf(req, res);
  if (!ctx) return;
  const diagnosis = await TechnicianDiagnosis.findOne({
    _id: req.params.id,
    companyId: ctx.dataCompanyId,
    technicianName: ctx.technicianName
  });
  if (!diagnosis) return res.status(404).json({ error: 'Planilla no encontrada' });
  if (diagnosis.status !== 'draft') {
    return res.status(409).json({ error: 'Solo se puede regenerar el reporte mientras es un borrador' });
  }
  const sale = await Sale.findOne({ _id: diagnosis.saleId, companyId: ctx.dataCompanyId })
    .select('vehicle customer')
    .lean();
  try {
    diagnosis.report = await generateTechnicianReport({
      plate: diagnosis.plate,
      mileage: diagnosis.mileage,
      customerName: sale?.customer?.name || '',
      vehicle: [sale?.vehicle?.brand, sale?.vehicle?.line, sale?.vehicle?.year].filter(Boolean).join(' '),
      sections: diagnosis.sections,
      generalNote: diagnosis.generalNote || ''
    });
    await diagnosis.save();
    res.json({ diagnosis: publicDiagnosis(diagnosis) });
  } catch (err) {
    const status = err instanceof DiagnosisProviderError ? err.httpStatus : 500;
    logger.error('technician.report.error', { error: err?.message });
    res.status(status).json({ error: err?.message || 'No se pudo generar el reporte' });
  }
};

export const technicianLabor = async (req, res) => {
  const ctx = await contextOf(req, res);
  if (!ctx) return;
  const period = await findCurrentPayrollPeriod(ctx.dataCompanyId);
  const range = period?.startDate && period?.endDate
    ? { closedAt: { $gte: period.startDate, $lte: period.endDate } }
    : {};
  const sales = await Sale.find({ companyId: ctx.dataCompanyId, status: 'closed', ...range })
    .select('number vehicle.plate closedAt laborCommissions')
    .sort({ closedAt: -1 })
    .lean();
  const lines = [];
  for (const sale of sales) {
    for (const commission of sale.laborCommissions || []) {
      if (String(commission.technician || '').trim().toUpperCase() !== ctx.technicianName) continue;
      lines.push({
        saleNumber: sale.number || null,
        plate: sale.vehicle?.plate || '',
        date: sale.closedAt,
        kind: commission.kind || '',
        itemName: commission.itemName || '',
        share: Number(commission.share) || 0
      });
    }
  }
  const settlements = await PayrollSettlement.find({
    companyId: ctx.dataCompanyId,
    technicianName: ctx.technicianName,
    status: { $in: ['approved', 'paid', 'partially_paid'] }
  }).populate('periodId', 'startDate endDate periodType').sort({ createdAt: -1 }).limit(24).lean();

  res.json({
    period: period ? { startDate: period.startDate, endDate: period.endDate, periodType: period.periodType } : null,
    total: lines.reduce((sum, line) => sum + line.share, 0),
    lines,
    payments: settlements.map((row) => ({
      id: row._id,
      status: row.status,
      netTotal: row.netTotal || 0,
      paidAmount: row.paidAmount || 0,
      startDate: row.periodId?.startDate || null,
      endDate: row.periodId?.endDate || null,
      createdAt: row.createdAt
    }))
  });
};

export const technicianSettlementPdf = async (req, res) => {
  const ctx = await contextOf(req, res);
  if (!ctx) return;
  const settlement = await PayrollSettlement.findOne({
    _id: req.params.id,
    companyId: ctx.dataCompanyId,
    technicianName: ctx.technicianName
  }).select('_id');
  if (!settlement) return res.status(404).json({ error: 'Comprobante no encontrado' });
  req.companyId = ctx.dataCompanyId;
  return generateSettlementPdf(req, res);
};

export const listReviews = async (req, res) => {
  const pageSize = 10;
  const page = Math.max(1, Number(req.query.page) || 1);
  const plate = String(req.query.plate || '').trim();
  const filter = { companyId: req.companyId, status: { $in: ['submitted', 'published'] } };
  if (plate) {
    const safe = plate.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filter.plate = { $regex: safe, $options: 'i' };
  }
  const total = await TechnicianDiagnosis.countDocuments(filter);
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(page, pages);
  const rows = await TechnicianDiagnosis.find(filter)
    .sort({ submittedAt: -1, updatedAt: -1 })
    .skip((current - 1) * pageSize)
    .limit(pageSize)
    .select('plate technicianName status mileage submittedAt publishedAt')
    .lean();
  res.json({
    page: current,
    pages,
    total,
    diagnoses: rows.map((row) => ({
      id: row._id,
      plate: row.plate || '',
      technicianName: row.technicianName || '',
      status: row.status,
      mileage: row.mileage,
      submittedAt: row.submittedAt || null,
      publishedAt: row.publishedAt || null
    }))
  });
};

export const publishReview = async (req, res) => {
  const diagnosis = await TechnicianDiagnosis.findOne({ _id: req.params.id, companyId: req.companyId, status: 'submitted' });
  if (!diagnosis) return res.status(404).json({ error: 'No hay un diagnóstico pendiente de revisión' });
  if (!diagnosis.report?.generatedAt) return res.status(400).json({ error: 'El reporte todavía no está generado' });
  diagnosis.status = 'published';
  diagnosis.publishedAt = new Date();
  await diagnosis.save();
  try { await broadcastPending(diagnosis.companyId); } catch (err) {
    logger.error('diagnosis.pending.error', { error: err?.message });
  }
  res.json({ diagnosis: publicDiagnosis(diagnosis) });
};

export const returnReview = async (req, res) => {
  const diagnosis = await TechnicianDiagnosis.findOne({ _id: req.params.id, companyId: req.companyId, status: 'submitted' });
  if (!diagnosis) return res.status(404).json({ error: 'No hay un diagnóstico pendiente de revisión' });
  diagnosis.status = 'draft';
  diagnosis.submittedAt = null;
  diagnosis.reviewNote = String(req.body?.note || '').trim().slice(0, 500);
  await diagnosis.save();
  try { await broadcastPending(diagnosis.companyId); } catch (err) {
    logger.error('diagnosis.pending.error', { error: err?.message });
  }
  res.json({ diagnosis: publicDiagnosis(diagnosis) });
};

export const getReviewNotes = async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(404).json({ error: 'No hay un diagnóstico para cotizar' });
  const diagnosis = await TechnicianDiagnosis.findOne({
    _id: req.params.id,
    companyId: req.companyId,
    status: { $in: ['submitted', 'published'] }
  }).select('plate sections generalNote status').lean();
  if (!diagnosis) return res.status(404).json({ error: 'No hay un diagnóstico para cotizar' });
  const notes = normalizeChecklist(diagnosis.sections)
    .filter((section) => section.note)
    .map((section) => ({
      id: section.id,
      title: section.title,
      rating: section.rating,
      ratingLabel: ratingLabel(section.rating),
      note: section.note
    }));
  res.json({
    plate: diagnosis.plate || '',
    status: diagnosis.status,
    generalNote: String(diagnosis.generalNote || '').trim(),
    notes
  });
};

export const pendingReviewCount = async (req, res) => {
  const pending = await pendingCount(req.companyId);
  res.json({ pending });
};

export const reviewDiagnosisPdf = async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(404).json({ error: 'No hay reporte para este diagnóstico' });
  const diagnosis = await TechnicianDiagnosis.findOne({
    _id: req.params.id,
    companyId: req.companyId,
    status: { $in: ['submitted', 'published'] },
    'report.generatedAt': { $ne: null }
  }).lean();
  if (!diagnosis?.report) return res.status(404).json({ error: 'No hay reporte para este diagnóstico' });
  const company = await Company.findById(req.companyId).select('name').lean();
  const pdf = await renderDiagnosisPdf(diagnosis, company?.name || '');
  sendDiagnosisPdf(res, pdf, diagnosis);
};

export const technicianDiagnosisPdf = async (req, res) => {
  const ctx = await contextOf(req, res);
  if (!ctx) return;
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(404).json({ error: 'No hay reporte para este diagnóstico' });
  const diagnosis = await TechnicianDiagnosis.findOne({
    _id: req.params.id,
    companyId: ctx.dataCompanyId,
    technicianName: ctx.technicianName,
    'report.generatedAt': { $ne: null }
  }).lean();
  if (!diagnosis?.report) return res.status(404).json({ error: 'No hay reporte para este diagnóstico' });
  const pdf = await renderDiagnosisPdf(diagnosis, ctx.sessionCompany?.name || '');
  sendDiagnosisPdf(res, pdf, diagnosis);
};
