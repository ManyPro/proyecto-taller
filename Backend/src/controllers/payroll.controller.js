import CompanyPayrollConcept from '../models/CompanyPayrollConcept.js';
import TechnicianAssignment from '../models/TechnicianAssignment.js';
import PayrollPeriod from '../models/PayrollPeriod.js';
import PayrollSettlement from '../models/PayrollSettlement.js';
import CashFlowEntry from '../models/CashFlowEntry.js';
import Sale from '../models/Sale.js';
import EmployeeLoan from '../models/EmployeeLoan.js';
import PriceEntry from '../models/PriceEntry.js';
import PDFDocument from 'pdfkit';
import Template from '../models/Template.js';
import Handlebars from 'handlebars';
import Company from '../models/Company.js';
import { htmlToPdfBuffer } from '../lib/htmlToPdf.js';
import { computeBalance, recomputeAccountBalances } from './cashflow.controller.js';
import mongoose from 'mongoose';
import { createPeriodRange, parseDate, isValidDate, compareDates, localToUTC, now as utcNow } from '../lib/dateTime.js';
import { publish } from '../lib/live.js';
import { logger } from '../lib/logger.js';
import {
  bogotaPeriodRange,
  getWeeklyPeriodYmdRange,
  isWeeklyPeriodActiveWindow,
  shouldCloseCurrentWeeklyPeriod,
  weeklyScheduleStatus
} from '../lib/payrollPeriodSchedule.js';

export const listConcepts = async (req, res) => {
  try {
    // Asegurar conceptos automáticos del sistema
    await Promise.all([
      ensureLoanConcept(req.companyId),
      ensureLaborConcept(req.companyId)
    ]);
    const concepts = await CompanyPayrollConcept.find({ companyId: req.companyId, isActive: true }).sort({ ordering: 1, name: 1 });
    res.json(concepts);
  } catch (err) {
    res.status(500).json({ error: 'Error al listar conceptos', message: err.message });
  }
};

function isSystemConceptCode(code) {
  const c = String(code || '').trim().toUpperCase();
  return c === 'PAGO_PRESTAMOS' || c === 'MANO_OBRA';
}

export const upsertConcept = async (req, res) => {
  try {
    const { id } = req.params;
    const { 
      type, amountType, code, name, defaultValue, isActive, ordering, 
      isVariable, variableFixedAmount,
      percentBaseType, percentBaseConceptId, percentBaseFixedValue 
    } = req.body;
    
    // Validaciones
    if (!type || !['earning', 'deduction', 'surcharge'].includes(type)) {
      return res.status(400).json({ error: 'Tipo inválido. Debe ser: earning, deduction o surcharge' });
    }
    if (!amountType || !['fixed', 'percent'].includes(amountType)) {
      return res.status(400).json({ error: 'Tipo de monto inválido. Debe ser: fixed o percent' });
    }
    if (!code || typeof code !== 'string' || code.trim().length === 0) {
      return res.status(400).json({ error: 'Código requerido' });
    }
    if (!name || typeof name !== 'string' || name.trim().length === 0) {
      return res.status(400).json({ error: 'Nombre requerido' });
    }
    if (typeof defaultValue !== 'number' || defaultValue < 0) {
      return res.status(400).json({ error: 'Valor por defecto debe ser un número positivo' });
    }
    if (amountType === 'percent' && defaultValue > 100 && !req.body.allowOver100) {
      // Permitir porcentajes > 100 solo si se solicita explícitamente
      return res.status(400).json({ error: 'Porcentaje no puede ser mayor a 100%' });
    }
    
    // Validar concepto variable
    if (isVariable && (!variableFixedAmount || variableFixedAmount <= 0)) {
      return res.status(400).json({ error: 'Si el concepto es variable, debe tener un monto fijo mayor a 0' });
    }
    
    // Validar base de porcentaje
    if (amountType === 'percent') {
      if (!percentBaseType || !['total_gross', 'specific_concept', 'fixed_value'].includes(percentBaseType)) {
        return res.status(400).json({ error: 'Tipo de base de porcentaje inválido. Debe ser: total_gross, specific_concept o fixed_value' });
      }
      if (percentBaseType === 'specific_concept' && !percentBaseConceptId) {
        return res.status(400).json({ error: 'Si la base es un concepto específico, debe proporcionar el ID del concepto' });
      }
      if (percentBaseType === 'fixed_value' && (!percentBaseFixedValue || percentBaseFixedValue <= 0)) {
        return res.status(400).json({ error: 'Si la base es un valor fijo, debe ser mayor a 0' });
      }
    }
    
    const normalizedCode = code.trim().toUpperCase();
    if (!id && isSystemConceptCode(normalizedCode)) {
      return res.status(403).json({ error: 'Concepto reservado del sistema. No se puede crear manualmente.' });
    }

    const data = {
      companyId: req.companyId,
      type,
      amountType,
      code: normalizedCode,
      name: name.trim(),
      defaultValue,
      isActive: isActive !== false,
      ordering: ordering || 0,
      isVariable: isVariable === true,
      variableFixedAmount: isVariable ? (Number(variableFixedAmount) || 0) : 0,
      // Base para porcentajes
      percentBaseType: amountType === 'percent' ? (percentBaseType || 'total_gross') : 'total_gross',
      percentBaseConceptId: amountType === 'percent' && percentBaseType === 'specific_concept' ? percentBaseConceptId : null,
      percentBaseFixedValue: amountType === 'percent' && percentBaseType === 'fixed_value' ? (Number(percentBaseFixedValue) || 0) : 0
    };
    
    let doc;
    if (id) {
      // Actualizar: verificar que existe y pertenece a la empresa
      const existing = await CompanyPayrollConcept.findOne({ _id: id, companyId: req.companyId });
      if (!existing) {
        return res.status(404).json({ error: 'Concepto no encontrado' });
      }
      // No permitir editar conceptos automáticos del sistema
      if (isSystemConceptCode(existing.code)) {
        return res.status(403).json({ error: 'Concepto del sistema. No se puede editar.' });
      }
      // Verificar duplicado de código (si cambió)
      if (data.code !== existing.code) {
        const duplicate = await CompanyPayrollConcept.findOne({ 
          companyId: req.companyId, 
          code: data.code,
          _id: { $ne: id }
        });
        if (duplicate) {
          return res.status(409).json({ error: 'Ya existe un concepto con ese código en esta empresa' });
        }
      }
      doc = await CompanyPayrollConcept.findOneAndUpdate(
        { _id: id, companyId: req.companyId },
        data,
        { new: true, runValidators: true }
      );
    } else {
      // Crear: verificar que no exista código duplicado
      const duplicate = await CompanyPayrollConcept.findOne({ 
        companyId: req.companyId, 
        code: data.code 
      });
      if (duplicate) {
        return res.status(409).json({ error: 'Ya existe un concepto con ese código en esta empresa' });
      }
      doc = await CompanyPayrollConcept.create(data);
    }
    
    res.status(id ? 200 : 201).json(doc);
  } catch (err) {
    if (err.name === 'ValidationError') {
      return res.status(400).json({ error: 'Error de validación', message: err.message });
    }
    if (err.code === 11000) {
      return res.status(409).json({ error: 'Ya existe un concepto con ese código en esta empresa' });
    }
    res.status(500).json({ error: 'Error al guardar concepto', message: err.message });
  }
};

export const deleteConcept = async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await CompanyPayrollConcept.findOne({ _id: id, companyId: req.companyId }).select({ code: 1 });
    if (!existing) {
      return res.status(404).json({ error: 'Concepto no encontrado' });
    }
    if (isSystemConceptCode(existing.code)) {
      return res.status(403).json({ error: 'Concepto del sistema. No se puede eliminar.' });
    }
    const result = await CompanyPayrollConcept.deleteOne({ _id: id, companyId: req.companyId });
    if (result.deletedCount === 0) {
      return res.status(404).json({ error: 'Concepto no encontrado' });
    }
    await TechnicianAssignment.deleteMany({ companyId: req.companyId, conceptId: id });
    res.status(204).end();
  } catch (err) {
    res.status(500).json({ error: 'Error al eliminar concepto', message: err.message });
  }
};

export const listAssignments = async (req, res) => {
  const { technicianId, technicianName } = req.query;
  const filter = { companyId: req.companyId };
  if (technicianId) filter.technicianId = technicianId;
  if (technicianName) filter.technicianName = String(technicianName).trim().toUpperCase();
  const items = await TechnicianAssignment.find(filter);
  res.json(items);
};

export const upsertAssignment = async (req, res) => {
  const { technicianId, technicianName, conceptId, valueOverride, isActive } = req.body;
  const query = { companyId: req.companyId, conceptId };
  if (technicianId) query.technicianId = technicianId;
  if (!technicianId && technicianName) query.technicianName = String(technicianName).trim().toUpperCase();
  const update = { valueOverride, isActive: isActive !== false };
  const doc = await TechnicianAssignment.findOneAndUpdate(query, update, { new: true, upsert: true });
  res.json(doc);
};

export const removeAssignment = async (req, res) => {
  try {
    const technicianId = req.body?.technicianId || req.query?.technicianId;
    const technicianName = req.body?.technicianName || req.query?.technicianName;
    const conceptId = req.body?.conceptId || req.query?.conceptId;
    if (!conceptId) {
      return res.status(400).json({ error: 'conceptId requerido' });
    }
    
    const filter = { companyId: req.companyId, conceptId };
    if (technicianId) filter.technicianId = technicianId;
    if (!technicianId && technicianName) {
      filter.technicianName = String(technicianName).trim().toUpperCase();
    } else if (!technicianId && !technicianName) {
      return res.status(400).json({ error: 'technicianId o technicianName requerido' });
    }
    
    const result = await TechnicianAssignment.deleteOne(filter);
    if (result.deletedCount === 0) {
      return res.status(404).json({ error: 'Asignación no encontrada' });
    }
    
    res.status(204).end();
  } catch (err) {
    res.status(500).json({ error: 'Error al eliminar asignación', message: err.message });
  }
};

export const createPeriod = async (req, res) => {
  try {
    const { periodType, startDate, endDate } = req.body;
    
    // Validaciones
    if (!startDate || !endDate) {
      return res.status(400).json({ error: 'startDate y endDate son requeridos' });
    }
    
    // Usar el util de fechas para crear el rango del período
    // Esto asegura que el inicio sea 00:00:00 y el fin sea 23:59:59.999
    const periodRange = createPeriodRange(startDate, endDate);
    const start = periodRange.start;
    const end = periodRange.end;
    
    if (!isValidDate(start) || !isValidDate(end)) {
      return res.status(400).json({ error: 'Fechas inválidas' });
    }
    
    if (compareDates(end, start) <= 0) {
      return res.status(400).json({ error: 'La fecha de fin debe ser posterior a la fecha de inicio' });
    }
    
    // NOTA: Se permiten períodos que se solapen para soportar diferentes frecuencias de pago
    // (ej: algunos empleados quincenal, otros semanal)
    // Solo se previene crear un período con las mismas fechas exactas si ya existe uno ABIERTO
    
    // Verificar si ya existe un período ABIERTO con las mismas fechas exactas
    const existingOpen = await PayrollPeriod.findOne({
      companyId: req.companyId,
      startDate: start,
      endDate: end,
      status: 'open'
    });
    
    if (existingOpen) {
      return res.status(409).json({ 
        error: 'Ya existe un período ABIERTO con estas fechas exactas',
        existing: {
          id: existingOpen._id,
          startDate: existingOpen.startDate,
          endDate: existingOpen.endDate,
          periodType: existingOpen.periodType
        }
      });
    }
    
    const validTypes = ['monthly', 'biweekly', 'weekly'];
    const type = validTypes.includes(periodType) ? periodType : 'monthly';
    
    try {
    const doc = await PayrollPeriod.create({ 
      companyId: req.companyId, 
      periodType: type, 
      startDate: start, 
      endDate: end,
      source: 'MANUAL'
    });
    
    res.status(201).json(doc);
    } catch (createErr) {
      // Si el error es por índice único (11000), verificar si es un período abierto
      if (createErr.code === 11000) {
        // El índice único todavía existe en la BD, verificar manualmente
        const existing = await PayrollPeriod.findOne({
          companyId: req.companyId,
          startDate: start,
          endDate: end
        });
        
        if (existing && existing.status === 'open') {
          return res.status(409).json({ 
            error: 'Ya existe un período ABIERTO con estas fechas exactas',
            existing: {
              id: existing._id,
              startDate: existing.startDate,
              endDate: existing.endDate,
              periodType: existing.periodType
            }
          });
        }
        
        // Si está cerrado, intentar crear de nuevo (puede haber un race condition)
        // O informar que necesita eliminar el índice único
        return res.status(500).json({ 
          error: 'Error: El índice único de la base de datos necesita ser eliminado. Contacta al administrador.',
          message: 'El sistema permite períodos duplicados si están cerrados, pero el índice único de MongoDB está bloqueando la operación.'
        });
      }
      throw createErr;
    }
  } catch (err) {
    console.error('Error en createPeriod:', err);
    res.status(500).json({ error: 'Error al crear período', message: err.message });
  }
};

export async function ensureCompanyPayrollPeriod(companyId) {
  const now = new Date();
  const { startYmd, endYmd } = getWeeklyPeriodYmdRange(now);
  const { start, end } = bogotaPeriodRange(startYmd, endYmd);

  await PayrollPeriod.updateMany({
    companyId,
    periodType: 'weekly',
    source: 'AUTO',
    status: 'open',
    endDate: { $lt: start }
  }, { $set: { status: 'closed' } });

  if (shouldCloseCurrentWeeklyPeriod(now)) {
    await PayrollPeriod.updateMany({
      companyId,
      periodType: 'weekly',
      source: 'AUTO',
      status: 'open',
      endDate: end
    }, { $set: { status: 'closed' } });
    return null;
  }

  if (!isWeeklyPeriodActiveWindow(now)) return null;

  const existing = await PayrollPeriod.findOne({
    companyId,
    periodType: 'weekly',
    source: 'AUTO',
    startDate: start,
    endDate: end
  });
  if (existing) return existing;

  return PayrollPeriod.create({
    companyId,
    periodType: 'weekly',
    source: 'AUTO',
    startDate: start,
    endDate: end,
    status: 'open'
  });
}

export async function findCurrentPayrollPeriod(companyId) {
  await ensureCompanyPayrollPeriod(companyId);
  const now = new Date();
  if (isWeeklyPeriodActiveWindow(now)) {
    const { startYmd, endYmd } = getWeeklyPeriodYmdRange(now);
    const { start, end } = bogotaPeriodRange(startYmd, endYmd);
    const weekly = await PayrollPeriod.findOne({
      companyId,
      status: 'open',
      periodType: 'weekly',
      source: 'AUTO',
      startDate: start,
      endDate: end
    });
    if (weekly) return weekly;
  }
  return PayrollPeriod.findOne({ companyId, status: 'open' }).sort({ startDate: -1, createdAt: -1 });
}

export async function runPayrollPeriodScheduleJob() {
  const companies = await Company.find({ active: { $ne: false } }).select('_id').lean();
  for (const company of companies) {
    try {
      await ensureCompanyPayrollPeriod(company._id);
    } catch (err) {
      logger.error('payroll.period.schedule.company.error', { companyId: String(company._id), err: err.message });
    }
  }
}

export const getCurrentPeriod = async (req, res) => {
  try {
    const period = await findCurrentPayrollPeriod(req.companyId);
    res.json({ period: period || null, schedule: weeklyScheduleStatus() });
  } catch (err) {
    res.status(500).json({ error: 'Error al obtener período actual', message: err.message });
  }
};

export const listOpenPeriods = async (req, res) => {
  try {
    await ensureCompanyPayrollPeriod(req.companyId);
    const items = await PayrollPeriod.find({ companyId: req.companyId, status: 'open' }).sort({ startDate: -1 });
    res.json(items);
  } catch (err) {
    res.status(500).json({ error: 'Error al listar períodos abiertos', message: err.message });
  }
};

export const listAllPeriods = async (req, res) => {
  try {
    await ensureCompanyPayrollPeriod(req.companyId);
    const { status } = req.query;
    const filter = { companyId: req.companyId };
    if (status === 'open' || status === 'closed') {
      filter.status = status;
    }
    const limit = Math.min(10, Math.max(1, Number(req.query.limit) || 10));
    const skip = Math.max(0, Number(req.query.skip) || 0);
    const [items, total] = await Promise.all([
      PayrollPeriod.find(filter).sort({ startDate: -1, createdAt: -1 }).skip(skip).limit(limit).lean(),
      PayrollPeriod.countDocuments(filter)
    ]);

    const periodIds = items.map((period) => period._id);
    const companyMatch = mongoose.Types.ObjectId.isValid(String(req.companyId))
      ? new mongoose.Types.ObjectId(String(req.companyId))
      : req.companyId;
    const paidRows = periodIds.length
      ? await PayrollSettlement.aggregate([
        { $match: { companyId: companyMatch, periodId: { $in: periodIds }, paidAmount: { $gt: 0 } } },
        { $group: { _id: { periodId: '$periodId', technicianName: '$technicianName' }, paid: { $sum: '$paidAmount' } } }
      ])
      : [];

    const paidByPeriod = new Map();
    for (const row of paidRows) {
      const periodKey = String(row._id.periodId);
      if (!paidByPeriod.has(periodKey)) paidByPeriod.set(periodKey, { paidTotal: 0, technicians: [] });
      const bucket = paidByPeriod.get(periodKey);
      const paid = Math.round(Number(row.paid) || 0);
      bucket.paidTotal += paid;
      bucket.technicians.push({ name: row._id.technicianName || 'Sin nombre', paid });
    }
    for (const bucket of paidByPeriod.values()) {
      bucket.technicians.sort((a, b) => String(a.name).localeCompare(String(b.name), 'es'));
    }

    res.json({
      items: items.map((period) => {
        const paid = paidByPeriod.get(String(period._id)) || { paidTotal: 0, technicians: [] };
        return { ...period, paidTotal: paid.paidTotal, technicians: paid.technicians };
      }),
      total,
      skip,
      limit,
      hasMore: skip + items.length < total
    });
  } catch (err) {
    res.status(500).json({ error: 'Error al listar períodos', message: err.message });
  }
};

export const closePeriod = async (req, res) => {
  try {
    const { id } = req.params;
    const period = await PayrollPeriod.findOne({ _id: id, companyId: req.companyId });
    
    if (!period) {
      return res.status(404).json({ error: 'Período no encontrado' });
    }
    
    if (period.status === 'closed') {
      return res.status(400).json({ error: 'El período ya está cerrado' });
    }
    
    period.status = 'closed';
    await period.save();
    
    res.json(period);
  } catch (err) {
    res.status(500).json({ error: 'Error al cerrar período', message: err.message });
  }
};

function computeSettlementItems({ selectedConcepts, assignments, technicianName }){
  const items = [];
  // Solo aplicar conceptos seleccionados
  for(const c of selectedConcepts){
    const override = assignments.find(a => {
      const techMatch = technicianName ? 
        (String(a.technicianName || '').toUpperCase() === String(technicianName).toUpperCase()) : 
        true;
      return techMatch && String(a.conceptId) === String(c._id);
    });
    const value = override?.valueOverride ?? c.defaultValue ?? 0;
    let amount = 0;
    if(c.amountType === 'fixed') {
      amount = value;
    } else {
      // Para porcentajes, necesitamos una base (usaremos comisión si existe, sino 0)
      // El porcentaje se aplicará sobre la comisión total del técnico
      amount = 0; // Se calculará después con la comisión
    }
    items.push({ 
      conceptId: c._id, 
      name: c.name, 
      type: c.type, 
      base: 0, 
      value: amount, 
      calcRule: c.amountType,
      isPercent: c.amountType === 'percent',
      percentValue: c.amountType === 'percent' ? value : null,
      // Información de base para porcentajes
      percentBaseType: c.percentBaseType || 'total_gross',
      percentBaseConceptId: c.percentBaseConceptId || null,
      percentBaseFixedValue: c.percentBaseFixedValue || 0
    });
  }
  return items;
}

// Asegurar que el concepto PAGO_PRESTAMOS existe
async function ensureLoanConcept(companyId) {
  let concept = await CompanyPayrollConcept.findOne({ 
    companyId, 
    code: 'PAGO_PRESTAMOS' 
  });
  
  if (!concept) {
    concept = await CompanyPayrollConcept.create({
      companyId,
      code: 'PAGO_PRESTAMOS',
      name: 'Pago préstamos',
      type: 'deduction',
      amountType: 'fixed',
      defaultValue: 0,
      ordering: 200,
      isActive: true
    });
  }
  
  return concept;
}

// Asegurar que el concepto MANO_OBRA existe (concepto automático para liquidación desde ventas)
async function ensureLaborConcept(companyId) {
  let concept = await CompanyPayrollConcept.findOne({
    companyId,
    code: 'MANO_OBRA'
  });
  if (!concept) {
    concept = await CompanyPayrollConcept.create({
      companyId,
      code: 'MANO_OBRA',
      name: 'Mano de obra',
      type: 'earning',
      amountType: 'fixed',
      defaultValue: 0,
      ordering: 50,
      isActive: true
    });
  }
  return concept;
}

function calculateTotals(items){
  const grossTotal = items.filter(i => i.type !== 'deduction').reduce((a,b)=>a+b.value,0);
  const deductionsTotal = items.filter(i => i.type === 'deduction').reduce((a,b)=>a+b.value,0);
  const netTotal = grossTotal - deductionsTotal;
  return { grossTotal, deductionsTotal, netTotal };
}

function normalizeTechName(name) {
  return String(name || '').trim().toUpperCase();
}

function technicianReceivesLaborCommission(companyDoc, techNameUpper) {
  const tech = normalizeTechName(techNameUpper);
  if (!tech || !companyDoc) return true;
  const technicians = Array.isArray(companyDoc.technicians) ? companyDoc.technicians : [];
  const record = technicians.find((t) => {
    const name = typeof t === 'string' ? t : t?.name;
    return normalizeTechName(name) === tech;
  });
  if (!record || typeof record === 'string') return true;
  return record.receivesLaborCommission !== false;
}

function buildVehicleLabelFromSale(sale) {
  const plate = String(sale?.vehicle?.plate || '').trim();
  const brand = String(sale?.vehicle?.brand || '').trim();
  const line = String(sale?.vehicle?.line || '').trim();
  const engine = String(sale?.vehicle?.engine || '').trim();
  const year = sale?.vehicle?.year != null ? String(sale.vehicle.year).trim() : '';
  // Queremos un label corto y útil para UI/PDF: PLACA + (MODELO/LÍNEA)
  // Ej: "ZXX523 · LOGAN" / "BMU757 · DUSTER"
  const model = line || brand || '';
  const label = plate && model ? `${plate} · ${model}` : (plate || model);
  // Si NO hay modelo pero sí motor/año, agregarlos (solo como fallback)
  if (label && !model) {
    const extra = [engine, year].filter(Boolean).join(' ');
    return extra ? `${label} · ${extra}` : label;
  }
  return label;
}

/**
 * Extrae detalles de comisión para un técnico desde una venta.
 * - Si hay `laborCommissions`, son la fuente de verdad.
 * - Si NO hay `laborCommissions`, hace fallback a `laborShare/laborValue/laborPercent` (legacy),
 *   pero SOLO cuando la venta está asociada al técnico por los campos de técnico.
 */
function extractCommissionDetailsFromSale(sale, techNameUpper) {
  const details = [];
  const tech = normalizeTechName(techNameUpper);
  if (!tech) return details;

  const lines = Array.isArray(sale?.laborCommissions) ? sale.laborCommissions : [];

  // Si existen comisiones por línea, son la fuente de verdad.
  if (lines.length > 0) {
    for (const lc of lines) {
      const lineTech = normalizeTechName(lc?.technician || lc?.technicianName);
      if (lineTech !== tech) continue;
      details.push({
        kind: lc?.kind || '',
        itemName: lc?.itemName || '',
        laborValue: Number(lc?.laborValue || 0),
        percent: Number(lc?.percent || 0),
        share: Number(lc?.share || 0)
      });
    }
    return details;
  }

  // Fallback legacy: solo si la venta corresponde al técnico (evitar duplicar cuando existen líneas para otros)
  const saleTechMatch =
    normalizeTechName(sale?.closingTechnician) === tech ||
    normalizeTechName(sale?.technician) === tech ||
    normalizeTechName(sale?.initialTechnician) === tech;
  if (!saleTechMatch) return details;

  const laborValue = Number(sale?.laborValue || 0);
  const laborPercent = Number(sale?.laborPercent || 0);
  let laborShare = Number(sale?.laborShare || 0);
  if ((!Number.isFinite(laborShare) || laborShare <= 0) && Number.isFinite(laborValue) && laborValue > 0 && Number.isFinite(laborPercent) && laborPercent > 0) {
    laborShare = Math.round(laborValue * (laborPercent / 100));
  }

  if (Number.isFinite(laborShare) && laborShare > 0) {
    const pct = Number.isFinite(laborPercent) && laborPercent > 0
      ? laborPercent
      : (Number.isFinite(laborValue) && laborValue > 0 ? Math.round((laborShare / laborValue) * 100) : 0);
    details.push({
      kind: '',
      laborValue: Number.isFinite(laborValue) ? laborValue : 0,
      percent: Number.isFinite(pct) ? pct : 0,
      share: laborShare
    });
  }

  return details;
}

function pickServiceNameFromSale(sale) {
  const items = Array.isArray(sale?.items) ? sale.items : [];
  if (items.length === 0) return '';

  // Preferir líneas que representan servicio/combo (no inventario físico)
  const preferred = items.filter(it => {
    const src = String(it?.source || '').toLowerCase();
    return src === 'service' || src === 'price';
  });
  const pool = preferred.length ? preferred : items;

  // Elegir la línea más representativa: por total más alto, fallback primera.
  let best = pool[0];
  let bestTotal = Number(best?.total) || (Number(best?.qty || 0) * Number(best?.unitPrice || 0)) || 0;
  for (const it of pool) {
    const tot = Number(it?.total) || (Number(it?.qty || 0) * Number(it?.unitPrice || 0)) || 0;
    if (tot > bestTotal) {
      best = it;
      bestTotal = tot;
    }
  }

  const name = String(best?.name || '').trim();
  if (name) return name;
  const sku = String(best?.sku || '').trim();
  return sku || '';
}

async function pickServiceNameFromSaleForLabor({ sale, targetLaborValue, companyId, priceCache }) {
  const items = Array.isArray(sale?.items) ? sale.items : [];
  if (items.length === 0) return pickServiceNameFromSale(sale);

  const target = Number(targetLaborValue || 0);
  if (!Number.isFinite(target) || target <= 0) return pickServiceNameFromSale(sale);

  const candidates = [];

  for (const it of items) {
    const src = String(it?.source || '').toLowerCase();
    if (src !== 'price' && src !== 'service') continue;

    const refId = it?.refId;
    const refStr = refId ? String(refId) : '';
    if (!mongoose.Types.ObjectId.isValid(refStr)) continue;

    let pe = priceCache.get(refStr);
    if (pe === undefined) {
      pe = await PriceEntry.findOne({ _id: refStr, companyId }).select({ name: 1, laborValue: 1, type: 1 }).lean();
      priceCache.set(refStr, pe || null);
    }
    if (!pe) continue;

    const lv = Number(pe.laborValue || 0);
    const qty = Number(it?.qty || 1) || 1;
    const base = lv * qty;
    if (!Number.isFinite(base) || base <= 0) continue;

    const label = String(pe.name || it?.name || it?.sku || '').trim();
    if (!label) continue;

    candidates.push({ label, base, diff: Math.abs(base - target) });
  }

  if (candidates.length === 0) return pickServiceNameFromSale(sale);

  candidates.sort((a, b) => a.diff - b.diff);
  return candidates[0].label;
}

async function buildServiceCandidatesForSale({ sale, companyId, priceCache }) {
  const items = Array.isArray(sale?.items) ? sale.items : [];
  const candidates = [];
  for (const it of items) {
    const src = String(it?.source || '').toLowerCase();
    if (src !== 'price' && src !== 'service') continue;

    const refId = it?.refId;
    const refStr = refId ? String(refId) : '';
    if (!mongoose.Types.ObjectId.isValid(refStr)) continue;

    let pe = priceCache.get(refStr);
    if (pe === undefined) {
      pe = await PriceEntry.findOne({ _id: refStr, companyId }).select({ name: 1, laborValue: 1, laborKind: 1, type: 1 }).lean();
      priceCache.set(refStr, pe || null);
    }
    if (!pe) continue;

    const lv = Number(pe.laborValue || 0);
    const qty = Number(it?.qty || 1) || 1;
    const base = Math.round(lv * qty);
    if (!Number.isFinite(base) || base <= 0) continue;

    const label = String(pe.name || it?.name || it?.sku || '').trim();
    if (!label) continue;

    candidates.push({
      label,
      base,
      kind: String(pe.laborKind || '').trim(),
      used: false
    });
  }
  return candidates;
}

async function pickServiceNameFromCandidates({ candidates, targetLaborValue, targetKind }) {
  const target = Number(targetLaborValue || 0);
  const kind = String(targetKind || '').trim().toUpperCase();

  // 1) exact base + kind
  if (kind) {
    const exact = candidates.find(c => !c.used && c.base === target && String(c.kind || '').trim().toUpperCase() === kind);
    if (exact) return exact;
  }
  // 2) exact base
  const exactBase = candidates.find(c => !c.used && c.base === target);
  if (exactBase) return exactBase;

  // 3) closest base + kind
  if (kind) {
    const pool = candidates.filter(c => !c.used && String(c.kind || '').trim().toUpperCase() === kind);
    pool.sort((a, b) => Math.abs(a.base - target) - Math.abs(b.base - target));
    if (pool[0]) return pool[0];
  }
  // 4) closest base
  const pool = candidates.filter(c => !c.used);
  pool.sort((a, b) => Math.abs(a.base - target) - Math.abs(b.base - target));
  return pool[0] || null;
}

async function collectCommissionDetailsForSales({ sales, techNameUpper, startDate, endDate, companyId }) {
  const commissionDetails = [];
  let commission = 0;
  const priceCache = new Map(); // PriceEntryId -> doc|null

  for (const s of sales) {
    const saleClosedAt = s.closedAt ? new Date(s.closedAt) : null;
    if (!saleClosedAt || saleClosedAt < startDate || saleClosedAt > endDate) continue;

    const fromSale = extractCommissionDetailsFromSale(s, techNameUpper);
    const serviceCandidates = await buildServiceCandidatesForSale({ sale: s, companyId, priceCache });
    for (const d of fromSale) {
      const laborValue = Number(d.laborValue || 0);
      const percent = Number(d.percent || 0);
      const calculatedShare = Math.round(laborValue * (percent / 100));

      // Preferir el itemName guardado en laborCommissions (evita colisiones cuando varios items tienen el mismo laborValue)
      const itemName = String(d.itemName || '').trim();
      let serviceName = itemName;
      if (!serviceName) {
        const picked = await pickServiceNameFromCandidates({
          candidates: serviceCandidates,
          targetLaborValue: laborValue,
          targetKind: d.kind
        });
        if (picked) {
          picked.used = true;
          serviceName = picked.label;
        } else {
          serviceName = await pickServiceNameFromSaleForLabor({
            sale: s,
            targetLaborValue: laborValue,
            companyId,
            priceCache
          });
        }
      }
      const vehicleLabel = buildVehicleLabelFromSale(s);

      commissionDetails.push({
        ...d,
        share: calculatedShare,
        saleNumber: s.number || null,
        saleId: s._id || null,
        saleOpenedAt: s.createdAt || null,
        vehiclePlate: s.vehicle?.plate || null,
        vehicleLabel: vehicleLabel || null,
        serviceName: serviceName || null
      });

      commission += calculatedShare;
    }
  }

  return { commissionDetails, commission };
}

/**
 * Distribuye el pago de préstamos entre préstamos pendientes.
 * loanPayments puede ser:
 * - [{ loanId, amount }, ...] montos explícitos por préstamo (cada uno acotado al pendiente)
 * - [{ technicianName, totalAmount }] reparto proporcional del total
 * - [] usar total pendiente y reparto proporcional
 */
function computeLoanPaymentDistribution(pendingLoans, loanPayments = []) {
  const perLoan = [];
  if (!pendingLoans.length) {
    return { totalLoanPayment: 0, perLoan: [] };
  }

  const totalPendingAll = pendingLoans.reduce((sum, l) => sum + (l.amount - (l.paidAmount || 0)), 0);
  if (totalPendingAll <= 0) {
    return { totalLoanPayment: 0, perLoan: [] };
  }

  const hasExplicit = Array.isArray(loanPayments) && loanPayments.some(
    p => p && p.loanId != null && p.amount !== undefined && p.amount !== null
  );

  if (hasExplicit) {
    const byId = new Map();
    for (const p of loanPayments) {
      if (!p || p.loanId == null || p.amount == null) continue;
      const loan = pendingLoans.find(l => String(l._id) === String(p.loanId));
      if (!loan) continue;
      const pend = loan.amount - (loan.paidAmount || 0);
      const amt = Math.max(0, Math.round(Number(p.amount) || 0));
      const applied = Math.min(amt, pend);
      if (applied > 0) {
        byId.set(String(loan._id), (byId.get(String(loan._id)) || 0) + applied);
      }
    }
    let totalLoanPayment = 0;
    for (const loan of pendingLoans) {
      const pay = byId.get(String(loan._id)) || 0;
      if (pay > 0) {
        perLoan.push({ loan, paymentAmount: pay });
        totalLoanPayment += pay;
      }
    }
    return { totalLoanPayment, perLoan };
  }

  let totalLoanPayment = 0;
  if (loanPayments.length > 0 && loanPayments[0].totalAmount != null && loanPayments[0].totalAmount !== '') {
    totalLoanPayment = Math.max(0, Math.round(Number(loanPayments[0].totalAmount) || 0));
  } else {
    totalLoanPayment = totalPendingAll;
  }

  totalLoanPayment = Math.min(totalLoanPayment, totalPendingAll);
  if (totalLoanPayment <= 0) {
    return { totalLoanPayment: 0, perLoan: [] };
  }

  let remaining = totalLoanPayment;
  pendingLoans.forEach((loan, idx) => {
    if (remaining <= 0) return;
    const pending = loan.amount - (loan.paidAmount || 0);
    if (pending > 0) {
      const paymentAmount = idx === pendingLoans.length - 1
        ? remaining
        : Math.min(remaining, Math.round((totalLoanPayment * pending / totalPendingAll)));
      if (paymentAmount > 0) {
        perLoan.push({ loan, paymentAmount });
        remaining -= paymentAmount;
      }
    }
  });

  return { totalLoanPayment, perLoan };
}

export const previewSettlement = async (req, res) => {
  try {
    const { periodId, technicianId, technicianName, selectedConceptIds = [], loanPayments = [] } = req.body;
    
    // Validaciones
    if (!periodId) {
      return res.status(400).json({ error: 'periodId requerido' });
    }
    if (!technicianName && !technicianId) {
      return res.status(400).json({ error: 'technicianId o technicianName requerido' });
    }
    
    // Buscar período
    const period = await PayrollPeriod.findOne({ _id: periodId, companyId: req.companyId });
    if (!period) {
      return res.status(404).json({ error: 'Período no encontrado' });
    }
    
    const techNameUpper = technicianName ? String(technicianName).toUpperCase() : null;
    
    // Buscar asignaciones de conceptos para este técnico específico
    const assignmentFilter = { companyId: req.companyId, isActive: true };
    if (technicianId && technicianId.trim() !== '') {
      assignmentFilter.technicianId = technicianId;
    } else if (techNameUpper) {
      assignmentFilter.technicianName = techNameUpper;
    }
    
    const assignments = await TechnicianAssignment.find(assignmentFilter);
    
    // Obtener los conceptos asignados a este técnico
    const assignedConceptIds = assignments.map(a => a.conceptId);
    
    // Separar conceptos normales de conceptos especiales (COMMISSION, LOAN_PAYMENT)
    const specialConcepts = selectedConceptIds.filter(id => id === 'COMMISSION' || id === 'LOAN_PAYMENT');
    const normalConceptIds = selectedConceptIds.filter(id => id !== 'COMMISSION' && id !== 'LOAN_PAYMENT');

    const companyDoc = await Company.findById(req.companyId).select({ technicians: 1 }).lean();
    const technicianEligibleForLaborCommission = technicianReceivesLaborCommission(companyDoc, techNameUpper);
    const laborConcept = await ensureLaborConcept(req.companyId);
    const includeCommission =
      technicianEligibleForLaborCommission &&
      (
        specialConcepts.includes('COMMISSION') || // compat legacy
        selectedConceptIds.length === 0 ||        // modo "solo cálculo" desde frontend
        normalConceptIds.some(id => String(id) === String(laborConcept?._id))
      );
    
    // Buscar conceptos asignados que el usuario seleccionó (debe estar en ambos arrays)
    const validConceptIds = normalConceptIds.filter(id => assignedConceptIds.some(aid => String(aid) === String(id)));
    const selectedConcepts = await CompanyPayrollConcept.find({ 
      companyId: req.companyId, 
      _id: { $in: validConceptIds },
      isActive: true 
    });
    
    // Buscar concepto variable entre los conceptos seleccionados (si hay alguno marcado como variable)
    const includeVariable = selectedConcepts.some(c => c.isVariable);
    let variableConcept = null;
    if (includeVariable) {
      variableConcept = selectedConcepts.find(c => c.isVariable);
    }
    
    // Calcular comisión del técnico en el período
    // IMPORTANTE: Asegurar que las fechas se conviertan a Date objects y que closedAt no sea null
    const startDate = new Date(period.startDate);
    const endDate = new Date(period.endDate);
    // Ajustar endDate para incluir todo el día (hasta 23:59:59.999)
    endDate.setHours(23, 59, 59, 999);
    
    let commissionDetails = [];
    let commission = 0;
    if (includeCommission) {
      const sales = await Sale.find({
        companyId: req.companyId,
        status: 'closed',
        closedAt: {
          $ne: null,  // Excluir ventas sin fecha de cierre
          $gte: startDate,
          $lte: endDate
        },
        $or: [
          { 'laborCommissions.technician': techNameUpper },
          { 'laborCommissions.technicianName': techNameUpper },
          { closingTechnician: techNameUpper },
          { technician: techNameUpper },
          { initialTechnician: techNameUpper }
        ]
      }).sort({ createdAt: 1 }).select({
        laborCommissions: 1,
        laborValue: 1,
        laborPercent: 1,
        laborShare: 1,
        technician: 1,
        initialTechnician: 1,
        closingTechnician: 1,
        closedAt: 1,
        createdAt: 1,
        number: 1,
        vehicle: 1, // incluye plate/brand/line/engine/year para vehicleLabel
        items: 1
      });

      // Recolectar detalles de comisiones con porcentajes
      // IMPORTANTE: Solo incluir comisiones del técnico específico dentro del período
      ({ commissionDetails, commission } = await collectCommissionDetailsForSales({
        sales,
        techNameUpper,
        startDate,
        endDate,
        companyId: req.companyId
      }));
    }
    
    const commissionRounded = Math.round(commission * 100) / 100;
    
    // Construir notas con detalles de porcentajes
    let commissionNotes = '';
    if (commissionDetails.length > 0) {
      const details = commissionDetails.map(d => {
        const saleInfo = d.saleNumber ? ` (Venta #${d.saleNumber})` : '';
        if (d.kind) {
          return `${d.kind}: ${d.percent}% sobre ${Math.round(d.laborValue).toLocaleString('es-CO')} = ${Math.round(d.share).toLocaleString('es-CO')}${saleInfo}`;
        }
        return `${d.percent}% sobre ${Math.round(d.laborValue).toLocaleString('es-CO')} = ${Math.round(d.share).toLocaleString('es-CO')}${saleInfo}`;
      }).join('; ');
      commissionNotes = details;
    }
    
    // PRIMERO agregar las comisiones de ventas (solo si están incluidas, o si este preview es "solo cálculo" sin conceptos)
    const items = [];
    
    if (includeCommission) {
      // Agregar items individuales para cada porcentaje de participación de las ventas
      if (commissionDetails.length > 0) {
        // Agregar un item por cada línea de comisión con su porcentaje
        commissionDetails.forEach(detail => {
          // Recalcular share para asegurar que sea correcto
          const laborValue = Number(detail.laborValue || 0);
          const percent = Number(detail.percent || 0);
          const calculatedShare = Math.round(laborValue * (percent / 100));
          
          const saleInfo = detail.saleNumber ? ` (Venta #${detail.saleNumber})` : '';
          // Preferir nombre del servicio/combo (más útil que el tipo de MO)
          const serviceLabel = String(detail.serviceName || '').trim();
          const kindLabel = String(detail.kind || '').trim();
          const mainLabel = serviceLabel || kindLabel || 'técnico';
          const itemName = `Participación ${mainLabel} (${detail.percent}%)${saleInfo}`;
          
          items.push({
            conceptId: null,
            name: itemName,
            type: 'earning',
            base: Math.round(laborValue),
            value: calculatedShare, // Usar el cálculo correcto
            calcRule: `laborPercent:${detail.percent}`,
            notes: `${detail.percent}% sobre ${Math.round(laborValue).toLocaleString('es-CO')}${saleInfo}${serviceLabel && kindLabel ? ` · MO: ${kindLabel}` : ''}`,
            // Guardar información de porcentaje para liquidación
            isPercent: true,
            percentValue: detail.percent,
            percentBaseType: 'total_gross',
            percentBaseConceptId: null,
            percentBaseFixedValue: 0,
            saleNumber: detail.saleNumber || null,
            saleId: detail.saleId || null,
            saleOpenedAt: detail.saleOpenedAt || null,
            laborName: detail.kind || null,
            vehiclePlate: detail.vehiclePlate || null,
            vehicleLabel: detail.vehicleLabel || null,
            serviceName: detail.serviceName || null
          });
        });
      } else if (commissionRounded > 0) {
        // Fallback: si no hay detalles pero hay comisión, agregar item genérico
        items.push({
          conceptId: null,
          name: 'Comisión por ventas',
          type: 'earning',
          base: 0,
          value: commissionRounded,
          calcRule: 'sales.laborCommissions',
          notes: commissionNotes
        });
      }
    }
    
    // DESPUÉS agregar los conceptos seleccionados (excluyendo variables)
    const normalConcepts = selectedConcepts.filter(c => !c.isVariable);
    const conceptItems = computeSettlementItems({ 
      selectedConcepts: normalConcepts, 
      assignments, 
      technicianName: techNameUpper 
    });
    items.push(...conceptItems);
    
    // Calcular valores de porcentajes antes de aplicar concepto variable
    // IMPORTANTE: NO recalcular items de comisión (laborPercent) porque ya tienen el valor correcto
    const tempGross = items.filter(i => i.type !== 'deduction').reduce((sum, i) => sum + (i.value || 0), 0);
    items.forEach(item => {
      // Excluir items de comisión de ventas del recálculo (ya tienen el valor correcto)
      if (item.isPercent && item.percentValue && !item.calcRule?.startsWith('laborPercent')) {
        let baseAmount = 0;
        
        // Determinar la base según la configuración
        if (item.percentBaseType === 'fixed_value') {
          // Base es un valor fijo
          baseAmount = item.percentBaseFixedValue || 0;
        } else if (item.percentBaseType === 'specific_concept' && item.percentBaseConceptId) {
          // Base es un concepto específico (buscar el item con ese conceptId)
          const baseConceptItem = items.find(i => String(i.conceptId) === String(item.percentBaseConceptId));
          if (baseConceptItem) {
            baseAmount = baseConceptItem.value || 0;
          }
        } else {
          // Base es el total bruto (comportamiento por defecto)
          if (item.type === 'earning') {
            baseAmount = commissionRounded;
          } else {
            baseAmount = tempGross;
          }
        }
        
        item.value = Math.round((baseAmount * item.percentValue) / 100);
        item.base = baseAmount;
      }
    });
    
    // APLICAR CONCEPTO VARIABLE (antes de préstamos)
    // Calcular total SIN préstamos para verificar si necesita completar
    // IMPORTANTE: Incluir TODOS los descuentos, excluir SOLO préstamos (identificados por calcRule único)
    if (includeVariable && variableConcept && variableConcept.variableFixedAmount > 0) {
      // Filtrar items excluyendo préstamos (usando ID único LOAN_PAYMENT_DEDUCTION)
      // También excluir el concepto variable mismo si ya existe
      const itemsWithoutLoans = items.filter(item => {
        const calcRule = item.calcRule || '';
        // Excluir préstamos (usando ID único) y el concepto variable mismo
        return calcRule !== 'LOAN_PAYMENT_DEDUCTION' && 
               calcRule !== 'employee_loans' && 
               calcRule !== 'employee_loan' && 
               !calcRule.startsWith('variable:');
      });
      
      const tempTotals = calculateTotals(itemsWithoutLoans);
      const netBeforeVariable = tempTotals.netTotal;
      const fixedAmount = variableConcept.variableFixedAmount;
      
      // Si el neto (sin préstamos, pero CON todos los descuentos) es menor que el monto fijo, agregar diferencia como ingreso
      if (netBeforeVariable < fixedAmount) {
        const variableAmount = fixedAmount - netBeforeVariable;
        items.push({
          conceptId: variableConcept._id,
          name: variableConcept.name || 'Comisión ocasional',
          type: 'earning',
          base: netBeforeVariable,
          value: variableAmount,
          calcRule: `variable:${fixedAmount}`,
          notes: `Completa monto fijo de ${Math.round(fixedAmount).toLocaleString('es-CO')} (faltaban ${Math.round(variableAmount).toLocaleString('es-CO')})`
        });
        
        // NO recalcular porcentajes después de agregar el concepto variable
        // Los descuentos ya fueron calculados correctamente antes del concepto variable
        // El concepto variable completa el monto fijo, pero no debe afectar los descuentos ya calculados
      }
    }
    
    // AGREGAR PRÉSTAMOS PENDIENTES del empleado (solo si están seleccionados)
    const includeLoans = specialConcepts.includes('LOAN_PAYMENT');
    let loansInfo = [];
    
    if (includeLoans) {
      const pendingLoans = await EmployeeLoan.find({
        companyId: req.companyId,
        technicianName: techNameUpper,
        status: { $in: ['pending', 'partially_paid'] }
      }).sort({ loanDate: 1 });
      
      if (pendingLoans.length > 0) {
        const loanConcept = await ensureLoanConcept(req.companyId);
        
        loansInfo = pendingLoans.map(loan => ({
          loanId: String(loan._id),
          amount: loan.amount,
          paidAmount: loan.paidAmount || 0,
          pending: loan.amount - (loan.paidAmount || 0),
          description: loan.description || '',
          loanDate: loan.loanDate
        }));
        
        const { totalLoanPayment, perLoan } = computeLoanPaymentDistribution(pendingLoans, loanPayments);
        
        if (totalLoanPayment > 0) {
          for (const { loan, paymentAmount } of perLoan) {
            if (paymentAmount <= 0) continue;
            const pending = loan.amount - (loan.paidAmount || 0);
            items.push({
              conceptId: loanConcept._id,
              name: `Préstamo ${loan.description ? `(${loan.description})` : ''} - ${new Date(loan.loanDate).toLocaleDateString('es-CO')}`,
              type: 'deduction',
              base: pending,
              value: paymentAmount,
              calcRule: 'LOAN_PAYMENT_DEDUCTION',
              loanId: loan._id,
              notes: `Pago: ${paymentAmount.toLocaleString('es-CO')} de ${pending.toLocaleString('es-CO')} pendiente`
            });
          }
        }
      }
    }
    
    const { grossTotal, deductionsTotal, netTotal } = calculateTotals(items);
    
    res.json({
      periodId,
      technicianId,
      technicianName: techNameUpper,
      selectedConceptIds,
      assignedConceptIds, // Devolver también los conceptos asignados disponibles
      items,
      grossTotal,
      deductionsTotal,
      netTotal,
      loansInfo // Información detallada de préstamos para pagos parciales
    });
  } catch (err) {
    console.error('Error in previewSettlement:', err);
    res.status(500).json({ error: 'Error al previsualizar liquidación', message: err.message });
  }
};

export const approveSettlement = async (req, res) => {
  try {
    const { periodId, technicianId, technicianName, selectedConceptIds = [], loanPayments = [], commissionAmount = null } = req.body;
    // loanPayments: array de { technicianName, totalAmount } o { loanId, amount } con montos personalizados
    // commissionAmount: monto editado de comisiones (opcional)
    
    // Validaciones
    if (!periodId) {
      return res.status(400).json({ error: 'periodId requerido' });
    }
    if (!technicianName && !technicianId) {
      return res.status(400).json({ error: 'technicianId o technicianName requerido' });
    }
    
    // Usar la misma lógica que previewSettlement para calcular
    const period = await PayrollPeriod.findOne({ _id: periodId, companyId: req.companyId });
    if (!period) {
      return res.status(404).json({ error: 'Período no encontrado' });
    }
    
    const techNameUpper = technicianName ? String(technicianName).toUpperCase() : null;
    
    // Buscar asignaciones de conceptos para este técnico
    const assignmentFilter = { companyId: req.companyId, isActive: true };
    if (technicianId && technicianId.trim() !== '') {
      assignmentFilter.technicianId = technicianId;
    } else if (techNameUpper) {
      assignmentFilter.technicianName = techNameUpper;
    }
    
    const assignments = await TechnicianAssignment.find(assignmentFilter);
    const assignedConceptIds = assignments.map(a => a.conceptId);
    
    // Separar conceptos normales de conceptos especiales (COMMISSION, LOAN_PAYMENT)
    const specialConcepts = selectedConceptIds.filter(id => id === 'COMMISSION' || id === 'LOAN_PAYMENT');
    const normalConceptIds = selectedConceptIds.filter(id => id !== 'COMMISSION' && id !== 'LOAN_PAYMENT');
    
    // Buscar conceptos seleccionados que están asignados al técnico
    const validConceptIds = normalConceptIds.filter(id => assignedConceptIds.some(aid => String(aid) === String(id)));
    const selectedConcepts = await CompanyPayrollConcept.find({ 
      companyId: req.companyId, 
      _id: { $in: validConceptIds },
      isActive: true 
    });
    
    // Buscar concepto variable entre los conceptos seleccionados (si hay alguno marcado como variable)
    const includeVariable = selectedConcepts.some(c => c.isVariable);
    let variableConcept = null;
    if (includeVariable) {
      variableConcept = selectedConcepts.find(c => c.isVariable);
    }
    
    // Calcular comisión
    // IMPORTANTE: Asegurar que las fechas se conviertan a Date objects y que closedAt no sea null
    const startDate = new Date(period.startDate);
    const endDate = new Date(period.endDate);
    // Ajustar endDate para incluir todo el día (hasta 23:59:59.999)
    endDate.setHours(23, 59, 59, 999);
    
    const companyDoc = await Company.findById(req.companyId).select({ technicians: 1 }).lean();
    const technicianEligibleForLaborCommission = technicianReceivesLaborCommission(companyDoc, techNameUpper);
    const laborConcept = await ensureLaborConcept(req.companyId);
    const includeCommission =
      technicianEligibleForLaborCommission &&
      (
        specialConcepts.includes('COMMISSION') || // compat legacy
        normalConceptIds.some(id => String(id) === String(laborConcept?._id))
      );

    let commissionDetails = [];
    let commission = 0;
    if (includeCommission) {
      const sales = await Sale.find({
        companyId: req.companyId,
        status: 'closed',
        closedAt: {
          $ne: null,  // Excluir ventas sin fecha de cierre
          $gte: startDate,
          $lte: endDate
        },
        $or: [
          { 'laborCommissions.technician': techNameUpper },
          { 'laborCommissions.technicianName': techNameUpper },
          { closingTechnician: techNameUpper },
          { technician: techNameUpper },
          { initialTechnician: techNameUpper }
        ]
      }).sort({ createdAt: 1 }).select({
        laborCommissions: 1,
        laborValue: 1,
        laborPercent: 1,
        laborShare: 1,
        technician: 1,
        initialTechnician: 1,
        closingTechnician: 1,
        closedAt: 1,
        createdAt: 1,
        number: 1,
        vehicle: 1, // incluye plate/brand/line/engine/year para vehicleLabel
        items: 1
      });

      // Recolectar detalles de comisiones con porcentajes
      // IMPORTANTE: Solo incluir comisiones del técnico específico dentro del período
      ({ commissionDetails, commission } = await collectCommissionDetailsForSales({
        sales,
        techNameUpper,
        startDate,
        endDate,
        companyId: req.companyId
      }));
    }
    
    const commissionRounded = Math.round(commission * 100) / 100;
    
    // Construir notas con detalles de porcentajes
    let commissionNotes = '';
    if (commissionDetails.length > 0) {
      const details = commissionDetails.map(d => {
        const saleInfo = d.saleNumber ? ` (Venta #${d.saleNumber})` : '';
        if (d.kind) {
          return `${d.kind}: ${d.percent}% sobre ${Math.round(d.laborValue).toLocaleString('es-CO')} = ${Math.round(d.share).toLocaleString('es-CO')}${saleInfo}`;
        }
        return `${d.percent}% sobre ${Math.round(d.laborValue).toLocaleString('es-CO')} = ${Math.round(d.share).toLocaleString('es-CO')}${saleInfo}`;
      }).join('; ');
      commissionNotes = details;
    }
    
    // PRIMERO agregar las comisiones de ventas (solo si están seleccionadas)
    const items = [];
    if (includeCommission && commissionRounded > 0) {
      // Usar monto editado si existe, sino usar el calculado
      const finalCommissionAmount = commissionAmount !== undefined && commissionAmount !== null 
        ? Math.min(Number(commissionAmount) || 0, commissionRounded)
        : commissionRounded;
      
      if (commissionDetails.length > 0) {
        // Agregar un item por cada línea de comisión con su porcentaje
        // Distribuir el monto total proporcionalmente si fue editado
        const totalOriginal = commissionDetails.reduce((sum, d) => {
          const laborValue = Number(d.laborValue || 0);
          const percent = Number(d.percent || 0);
          return sum + Math.round(laborValue * (percent / 100));
        }, 0);
        const ratio = totalOriginal > 0 ? finalCommissionAmount / totalOriginal : 1;
        
        commissionDetails.forEach(detail => {
          // Recalcular share base correctamente
          const laborValue = Number(detail.laborValue || 0);
          const percent = Number(detail.percent || 0);
          const baseShare = Math.round(laborValue * (percent / 100));
          const adjustedValue = Math.round(baseShare * ratio);
          
          const saleInfo = detail.saleNumber ? ` (Venta #${detail.saleNumber})` : '';
          // Preferir nombre del servicio/combo (más útil que el tipo de MO)
          const serviceLabel = String(detail.serviceName || '').trim();
          const kindLabel = String(detail.kind || '').trim();
          const mainLabel = serviceLabel || kindLabel || 'técnico';
          const itemName = `Participación ${mainLabel} (${detail.percent}%)${saleInfo}`;
          
          items.push({
            conceptId: null,
            name: itemName,
            type: 'earning',
            base: Math.round(laborValue),
            value: adjustedValue,
            calcRule: `laborPercent:${detail.percent}`,
            notes: `${detail.percent}% sobre ${Math.round(laborValue).toLocaleString('es-CO')}${saleInfo}${serviceLabel && kindLabel ? ` · MO: ${kindLabel}` : ''}`,
            // Guardar información de porcentaje para liquidación
            isPercent: true,
            percentValue: detail.percent,
            percentBaseType: 'total_gross',
            percentBaseConceptId: null,
            percentBaseFixedValue: 0,
            saleNumber: detail.saleNumber || null,
            saleId: detail.saleId || null,
            saleOpenedAt: detail.saleOpenedAt || null,
            laborName: detail.kind || null,
            vehiclePlate: detail.vehiclePlate || null,
            vehicleLabel: detail.vehicleLabel || null,
            serviceName: detail.serviceName || null
          });
        });
      } else if (finalCommissionAmount > 0) {
        // Fallback: si no hay detalles pero hay comisión, agregar item genérico
        items.push({
        conceptId: null,
        name: 'Comisión por ventas',
        type: 'earning',
        base: 0,
          value: finalCommissionAmount,
        calcRule: 'sales.laborCommissions',
          notes: commissionNotes
        });
      }
    }
    
    // DESPUÉS agregar los conceptos seleccionados (excluyendo variables)
    const normalConcepts = selectedConcepts.filter(c => !c.isVariable);
    const conceptItems = computeSettlementItems({ 
      selectedConcepts: normalConcepts, 
      assignments, 
      technicianName: techNameUpper 
    });
    items.push(...conceptItems);
    
    // Calcular valores de porcentajes antes de aplicar concepto variable
    // IMPORTANTE: NO recalcular items de comisión (laborPercent) porque ya tienen el valor correcto
    const tempGross = items.filter(i => i.type !== 'deduction').reduce((sum, i) => sum + (i.value || 0), 0);
    items.forEach(item => {
      // Excluir items de comisión de ventas del recálculo (ya tienen el valor correcto)
      if (item.isPercent && item.percentValue && !item.calcRule?.startsWith('laborPercent')) {
        let baseAmount = 0;
        
        // Determinar la base según la configuración
        if (item.percentBaseType === 'fixed_value') {
          // Base es un valor fijo
          baseAmount = item.percentBaseFixedValue || 0;
        } else if (item.percentBaseType === 'specific_concept' && item.percentBaseConceptId) {
          // Base es un concepto específico (buscar el item con ese conceptId)
          const baseConceptItem = items.find(i => String(i.conceptId) === String(item.percentBaseConceptId));
          if (baseConceptItem) {
            baseAmount = baseConceptItem.value || 0;
          }
        } else {
          // Base es el total bruto (comportamiento por defecto)
          if (item.type === 'earning') {
            baseAmount = commissionRounded;
          } else {
            baseAmount = tempGross;
          }
        }
        
        item.value = Math.round((baseAmount * item.percentValue) / 100);
        item.base = baseAmount;
      }
    });
    
    // APLICAR CONCEPTO VARIABLE (antes de préstamos)
    // Calcular total SIN préstamos para verificar si necesita completar
    // IMPORTANTE: Incluir TODOS los descuentos, excluir SOLO préstamos (identificados por calcRule único)
    if (includeVariable && variableConcept && variableConcept.variableFixedAmount > 0) {
      // Filtrar items excluyendo préstamos (usando ID único LOAN_PAYMENT_DEDUCTION)
      // También excluir el concepto variable mismo si ya existe
      const itemsWithoutLoans = items.filter(item => {
        const calcRule = item.calcRule || '';
        // Excluir préstamos (usando ID único) y el concepto variable mismo
        return calcRule !== 'LOAN_PAYMENT_DEDUCTION' && 
               calcRule !== 'employee_loans' && 
               calcRule !== 'employee_loan' && 
               !calcRule.startsWith('variable:');
      });
      
      const tempTotals = calculateTotals(itemsWithoutLoans);
      const netBeforeVariable = tempTotals.netTotal;
      const fixedAmount = variableConcept.variableFixedAmount;
      
      // Si el neto (sin préstamos, pero CON todos los descuentos) es menor que el monto fijo, agregar diferencia como ingreso
      if (netBeforeVariable < fixedAmount) {
        const variableAmount = fixedAmount - netBeforeVariable;
        items.push({
          conceptId: variableConcept._id,
          name: variableConcept.name || 'Comisión ocasional',
          type: 'earning',
          base: netBeforeVariable,
          value: variableAmount,
          calcRule: `variable:${fixedAmount}`,
          notes: `Completa monto fijo de ${Math.round(fixedAmount).toLocaleString('es-CO')} (faltaban ${Math.round(variableAmount).toLocaleString('es-CO')})`
        });
      }
    }
    
    // AGREGAR PRÉSTAMOS PENDIENTES del empleado (solo si están seleccionados)
    const includeLoans = specialConcepts.includes('LOAN_PAYMENT');
    let loanUpdates = [];
    
    if (includeLoans) {
      const pendingLoans = await EmployeeLoan.find({
        companyId: req.companyId,
        technicianName: techNameUpper,
        status: { $in: ['pending', 'partially_paid'] }
      }).sort({ loanDate: 1 });
      
      if (pendingLoans.length > 0) {
        const loanConcept = await ensureLoanConcept(req.companyId);
        
        const { totalLoanPayment, perLoan } = computeLoanPaymentDistribution(pendingLoans, loanPayments);
        
        if (totalLoanPayment > 0) {
          for (const { loan, paymentAmount } of perLoan) {
            if (paymentAmount <= 0) continue;
            const pending = loan.amount - (loan.paidAmount || 0);
            items.push({
              conceptId: loanConcept._id,
              name: `Préstamo ${loan.description ? `(${loan.description})` : ''} - ${new Date(loan.loanDate).toLocaleDateString('es-CO')}`,
              type: 'deduction',
              base: pending,
              value: paymentAmount,
              calcRule: 'LOAN_PAYMENT_DEDUCTION',
              loanId: loan._id,
              notes: `Pago: ${paymentAmount.toLocaleString('es-CO')} de ${pending.toLocaleString('es-CO')} pendiente`
            });
            
            const newPaidAmount = (loan.paidAmount || 0) + paymentAmount;
            const newStatus = newPaidAmount >= loan.amount ? 'paid' : 'partially_paid';
            
            loanUpdates.push({
              loanId: loan._id,
              paymentAmount,
              newPaidAmount,
              newStatus
            });
          }
        }
      }
    }
    
    // NO recalcular porcentajes después de agregar concepto variable
    // Los descuentos ya fueron calculados correctamente antes del concepto variable
    // El concepto variable completa el monto fijo, pero no debe afectar los descuentos ya calculados
    
    const { grossTotal, deductionsTotal, netTotal } = calculateTotals(items);
    
    // Guardar liquidación por técnico
    // Filtrar selectedConceptIds para solo incluir ObjectIds válidos (excluir 'COMMISSION', 'LOAN_PAYMENT')
    // Usar la variable validConceptIds que ya se filtró anteriormente (solo conceptos asignados válidos)
    const validConceptIdsForSave = (validConceptIds || []).filter(id => {
      // Verificar si es un ObjectId válido (manejar strings y ObjectIds)
      if (!id) return false;
      return mongoose.Types.ObjectId.isValid(String(id));
    });
    
    // Construir el filtro de búsqueda: usar technicianName cuando technicianId es null
    // Buscar primero por technicianName (más confiable cuando technicianId puede ser null)
    let existingSettlement = null;
    
    // Siempre buscar primero por technicianName, que es el índice único principal
    if (techNameUpper) {
      existingSettlement = await PayrollSettlement.findOne({
        companyId: req.companyId,
        periodId,
        technicianName: techNameUpper
      });
    }
    
    // Si no se encontró por technicianName y technicianId existe, buscar por technicianId
    if (!existingSettlement && technicianId && technicianId.trim() !== '' && mongoose.Types.ObjectId.isValid(technicianId)) {
      existingSettlement = await PayrollSettlement.findOne({
        companyId: req.companyId,
        periodId,
        technicianId: new mongoose.Types.ObjectId(technicianId)
      });
    }
    
    // Construir el objeto de actualización
    const updateData = { 
      selectedConceptIds: validConceptIdsForSave, // Solo ObjectIds válidos
      items,
      grossTotal,
      deductionsTotal,
      netTotal,
      technicianName: techNameUpper,
      status: 'approved',
      approvedBy: req.user?.id || null,
      approvedAt: new Date()
    };
    
    // Solo incluir technicianId si es válido.
    // IMPORTANTE: NO guardar technicianId:null, porque null entra en índices y rompe unicidad (dup key).
    if (technicianId && technicianId.trim() !== '' && mongoose.Types.ObjectId.isValid(technicianId)) {
      updateData.technicianId = new mongoose.Types.ObjectId(technicianId);
    } else {
      delete updateData.technicianId;
    }
    
    let doc;
    if (existingSettlement) {
      // Si existe, actualizar
      doc = await PayrollSettlement.findByIdAndUpdate(
        existingSettlement._id,
        updateData,
        { new: true }
      );
    } else {
      // Si no existe, intentar crear nuevo
      try {
        doc = await PayrollSettlement.create({
          companyId: req.companyId,
          periodId,
          ...updateData
        });
      } catch (createError) {
        // Si hay error de clave duplicada, buscar nuevamente y actualizar
        if (createError.code === 11000 || createError.message?.includes('duplicate key')) {
          // Buscar el documento duplicado
          const duplicateSettlement = await PayrollSettlement.findOne({
            companyId: req.companyId,
            periodId,
            technicianName: techNameUpper
          });
          
          if (duplicateSettlement) {
            // Actualizar el documento existente
            doc = await PayrollSettlement.findByIdAndUpdate(
              duplicateSettlement._id,
              updateData,
              { new: true }
            );
          } else {
            // Si no se encuentra, lanzar el error original
            throw createError;
          }
        } else {
          throw createError;
        }
      }
    }
    
    // Actualizar estado de préstamos si se pagaron (parcial o completo)
    if (loanUpdates.length > 0) {
      for (const update of loanUpdates) {
        await EmployeeLoan.findByIdAndUpdate(update.loanId, {
          paidAmount: update.newPaidAmount,
          status: update.newStatus,
          $addToSet: { settlementIds: doc._id }
        });
      }
    }
    
    res.json(doc);
  } catch (err) {
    console.error('Error in approveSettlement:', err);
    res.status(500).json({ error: 'Error al aprobar liquidación', message: err.message });
  }
};

/** Líneas de descuento por préstamo en liquidación aprobada */
function settlementLoanDeductionItems(items = []) {
  return (items || []).filter(i => {
    const r = i?.calcRule || '';
    return r === 'LOAN_PAYMENT_DEDUCTION' || r === 'employee_loans' || r === 'employee_loan';
  });
}

/**
 * Anula la aprobación: vuelve a borrador conservando ítems y montos.
 * Revierte abonos a préstamos vinculados a esta liquidación.
 * No permitido si ya hubo pago (paid / partially_paid).
 */
export const unapproveSettlement = async (req, res) => {
  try {
    const { settlementId } = req.body || {};
    if (!settlementId || !mongoose.Types.ObjectId.isValid(String(settlementId))) {
      return res.status(400).json({ error: 'settlementId válido requerido' });
    }

    const st = await PayrollSettlement.findOne({ _id: settlementId, companyId: req.companyId });
    if (!st) {
      return res.status(404).json({ error: 'Liquidación no encontrada' });
    }
    if (st.status === 'paid' || st.status === 'partially_paid') {
      return res.status(400).json({
        error: 'No se puede anular: esta liquidación ya tiene pagos registrados. Solo aplica a liquidaciones aprobadas sin pago.'
      });
    }
    if (st.status !== 'approved') {
      return res.status(400).json({ error: 'Solo se puede anular una liquidación en estado aprobada' });
    }

    const loanItems = settlementLoanDeductionItems(st.items);
    const loansLinked = await EmployeeLoan.find({
      companyId: req.companyId,
      settlementIds: st._id
    }).sort({ loanDate: 1 });

    const usedLoanIds = new Set();

    for (const item of loanItems) {
      const paymentAmount = Math.round(Number(item.value) || 0);
      if (paymentAmount <= 0) continue;

      let loan = null;
      const lid = item.loanId;
      if (lid && mongoose.Types.ObjectId.isValid(String(lid))) {
        loan = await EmployeeLoan.findOne({ _id: lid, companyId: req.companyId });
        if (loan && !(loan.settlementIds || []).some(id => String(id) === String(st._id))) {
          loan = null;
        }
      }
      if (!loan) {
        loan = loansLinked.find(l => !usedLoanIds.has(String(l._id)));
      }

      if (!loan) {
        return res.status(400).json({
          error: 'No se pudo asociar una línea de préstamo de la liquidación con un préstamo en el sistema. Revisá los datos o contactá soporte.'
        });
      }

      usedLoanIds.add(String(loan._id));

      const newPaidAmount = Math.max(0, (loan.paidAmount || 0) - paymentAmount);
      let newStatus = 'pending';
      if (newPaidAmount > 0) {
        newStatus = newPaidAmount >= loan.amount ? 'paid' : 'partially_paid';
      }

      await EmployeeLoan.findByIdAndUpdate(loan._id, {
        paidAmount: newPaidAmount,
        status: newStatus,
        $pull: { settlementIds: st._id }
      });
    }

    const leftover = loansLinked.filter(l => !usedLoanIds.has(String(l._id)));
    if (leftover.length > 0) {
      return res.status(400).json({
        error:
          'Hay préstamos vinculados a esta liquidación sin líneas de descuento reconocibles. No se anuló la aprobación para evitar inconsistencias. Contactá soporte.'
      });
    }

    st.status = 'draft';
    st.approvedBy = null;
    st.approvedAt = null;
    await st.save();

    res.json({
      ok: true,
      settlement: st,
      message: 'Aprobación anulada. La liquidación quedó en borrador; podés volver a previsualizar y aprobar.'
    });
  } catch (err) {
    console.error('Error in unapproveSettlement:', err);
    res.status(500).json({ error: 'Error al anular aprobación', message: err.message });
  }
};

export const paySettlement = async (req, res) => {
  try {
    // Soporte para pagos parciales: payments es un array de { accountId, amount, date?, notes? }
    // O formato legacy: { settlementId, accountId, date, notes } para un solo pago completo
    const { settlementId, accountId, date, notes, payments } = req.body;
    
    // Validaciones
    if (!settlementId) {
      return res.status(400).json({ error: 'settlementId requerido' });
    }
    
    const st = await PayrollSettlement.findOne({ _id: settlementId, companyId: req.companyId });
    if(!st) return res.status(404).json({ error: 'Liquidación no encontrada' });
    if(st.status === 'paid') return res.status(400).json({ error: 'Esta liquidación ya fue pagada completamente' });
    if(st.status !== 'approved' && st.status !== 'partially_paid') return res.status(400).json({ error: 'Solo se pueden pagar liquidaciones aprobadas' });

    const Account = (await import('../models/Account.js')).default;
    const netTotal = Math.abs(st.netTotal);
    const currentPaidAmount = st.paidAmount || 0;
    const remainingAmount = netTotal - currentPaidAmount;
    
    let paymentsToProcess = [];
    
    // Si viene payments (array de pagos parciales), usar ese formato
    if (Array.isArray(payments) && payments.length > 0) {
      paymentsToProcess = payments;
    } 
    // Si viene accountId (formato legacy), convertir a formato de pagos parciales
    else if (accountId) {
      const paymentAmount = remainingAmount; // Por defecto, pagar todo lo restante
      paymentsToProcess = [{ accountId, amount: paymentAmount, date, notes }];
    } else {
      return res.status(400).json({ error: 'Debes proporcionar accountId o payments' });
    }
    
    // Validar que la suma de los pagos no exceda el monto restante
    const totalPaymentAmount = paymentsToProcess.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
    if (totalPaymentAmount > remainingAmount) {
      const formatMoney = (val) => new Intl.NumberFormat('es-CO', { 
        style: 'currency', 
        currency: 'COP', 
        minimumFractionDigits: 0 
      }).format(val || 0);
      
      return res.status(400).json({ 
        error: 'Monto excedido', 
        message: `El total de los pagos (${formatMoney(totalPaymentAmount)}) excede el monto restante a pagar (${formatMoney(remainingAmount)})` 
      });
    }
    
    // Procesar cada pago
    const createdEntries = [];
    const paymentDateRaw = date ? localToUTC(date) : new Date();
    const currentNow = utcNow();
    // Evita desbalances por fechas futuras accidentales (timezone/UI)
    const paymentDate = (paymentDateRaw && paymentDateRaw > currentNow) ? currentNow : paymentDateRaw;
    // Rastrear balances por cuenta para pagos múltiples a la misma cuenta
    const accountBalances = new Map();
    
    for (const payment of paymentsToProcess) {
      const { accountId: payAccountId, amount: payAmount, date: payDate, notes: payNotes } = payment;
      
      if (!payAccountId) {
        return res.status(400).json({ error: 'accountId requerido en cada pago' });
      }
      
      const paymentAmount = Math.abs(Number(payAmount) || 0);
      if (paymentAmount <= 0) {
        continue; // Saltar pagos con monto 0
    }
    
    // Verificar que la cuenta existe
      const account = await Account.findOne({ _id: payAccountId, companyId: req.companyId });
    if (!account) {
        return res.status(404).json({ error: `Cuenta no encontrada: ${payAccountId}` });
      }
      
      // Calcular el balance actual de la cuenta
      // Si ya procesamos un pago a esta cuenta en este batch, usar el balance actualizado
      let currentBalance;
      if (accountBalances.has(payAccountId)) {
        // Usar el balance actualizado del pago anterior a esta cuenta
        currentBalance = accountBalances.get(payAccountId);
      } else {
        // Primera vez que procesamos esta cuenta, calcular balance desde la BD
        currentBalance = await computeBalance(payAccountId, req.companyId);
      }
      
      // Validar que haya balance suficiente
      if (currentBalance < paymentAmount) {
        const formatMoney = (val) => new Intl.NumberFormat('es-CO', { 
          style: 'currency', 
          currency: 'COP', 
          minimumFractionDigits: 0 
        }).format(val || 0);
        
        return res.status(400).json({ 
          error: 'Saldo insuficiente', 
          message: `La cuenta "${account.name}" no tiene saldo suficiente. Saldo disponible: ${formatMoney(currentBalance)}, Monto requerido: ${formatMoney(paymentAmount)}` 
        });
      }
      
      // Calcular el nuevo balance después del pago
      const newBalance = currentBalance - paymentAmount;
      
      // Actualizar el balance rastreado para esta cuenta
      accountBalances.set(payAccountId, newBalance);
      
      // Crear entrada de CashFlow para este pago parcial
      const entryDateRaw = payDate ? localToUTC(payDate) : paymentDate;
      const entryDate = (entryDateRaw && entryDateRaw > currentNow) ? currentNow : entryDateRaw;
    const entry = await CashFlowEntry.create({
      companyId: req.companyId,
        accountId: payAccountId,
        date: entryDate,
      kind: 'OUT',
      source: 'MANUAL',
      tag: 'SUELDOS',
      sourceRef: settlementId,
        description: `Pago de nómina: ${st.technicianName || 'Sin nombre'}${paymentsToProcess.length > 1 ? ` (Pago parcial ${createdEntries.length + 1}/${paymentsToProcess.length})` : ''}`,
        amount: paymentAmount,
        balanceAfter: newBalance,
      meta: { 
        type: 'PAYROLL', 
        category: 'PAYROLL',
        technicianId: st.technicianId, 
        technicianName: st.technicianName,
          settlementId,
          paymentIndex: createdEntries.length + 1,
          totalPayments: paymentsToProcess.length,
          notes: payNotes || notes || ''
        }
      });
      
      createdEntries.push(entry);
    }
    
    // Actualizar liquidación con los nuevos pagos
    const newPaidAmount = currentPaidAmount + totalPaymentAmount;
    const isFullyPaid = newPaidAmount >= netTotal;
    
    // Actualizar arrays de cashflow IDs
    const existingCashflowIds = st.paidCashflowIds || [];
    const newCashflowIds = createdEntries.map(e => e._id);
    const allCashflowIds = [...existingCashflowIds, ...newCashflowIds];
    
    st.paidAmount = newPaidAmount;
    st.paidCashflowIds = allCashflowIds;
    st.status = isFullyPaid ? 'paid' : 'partially_paid';
    
    // Mantener compatibilidad: si es el primer pago y es completo, guardar en paidCashflowId
    if (createdEntries.length === 1 && isFullyPaid && !st.paidCashflowId) {
      st.paidCashflowId = createdEntries[0]._id;
    }
    
    await st.save();

    // Recalcular balances secuenciales por cuenta afectada para mantener consistencia del libro
    const affectedAccountIds = [...new Set(createdEntries.map(e => String(e.accountId || '')).filter(Boolean))];
    for (const accId of affectedAccountIds) {
      try {
        await recomputeAccountBalances(req.companyId, accId);
      } catch (errRecompute) {
        console.error('[paySettlement] Error recalculando balance de cuenta', { accountId: accId, error: errRecompute?.message });
      }
    }

    // Publicar eventos de actualización en vivo para cada cuenta afectada
    // Agrupar por accountId para evitar múltiples eventos innecesarios
    const accountIds = new Set();
    for (const entry of createdEntries) {
      accountIds.add(String(entry.accountId));
    }
    
    // Intentar publicar para cada cuenta, sin fallar si alguna publicación falla
    for (const accId of accountIds) {
      try {
        await publish(req.companyId, 'cashflow:created', { accountId: accId });
      } catch (e) {
        // No fallar si no se puede publicar para esta cuenta
      }
    }

    res.json({ 
      ok: true, 
      settlement: st, 
      cashflow: createdEntries.length === 1 ? createdEntries[0] : createdEntries,
      payments: createdEntries.map(e => ({ entryId: e._id, accountId: e.accountId, amount: e.amount })),
      totalPaid: newPaidAmount,
      remaining: netTotal - newPaidAmount,
      isFullyPaid
    });
  } catch (err) {
    res.status(500).json({ error: 'Error al procesar pago', message: err.message });
  }
};

const formatPayrollMoney = (val) => new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  minimumFractionDigits: 0
}).format(val || 0);

export const payAllApprovedSettlements = async (req, res) => {
  try {
    const accountId = req.body?.accountId;
    if (!accountId || !mongoose.Types.ObjectId.isValid(String(accountId))) {
      return res.status(400).json({ error: 'Selecciona la cuenta de donde sale el dinero' });
    }

    const Account = (await import('../models/Account.js')).default;
    const account = await Account.findOne({ _id: accountId, companyId: req.companyId });
    if (!account) return res.status(404).json({ error: 'Cuenta no encontrada' });

    const settlements = await PayrollSettlement.find({
      companyId: req.companyId,
      status: 'approved',
      $or: [{ paidAmount: { $exists: false } }, { paidAmount: null }, { paidAmount: 0 }]
    }).sort({ createdAt: 1 });

    const payable = settlements
      .map((st) => ({ st, amount: Math.round(Math.abs(Number(st.netTotal) || 0)) }))
      .filter((row) => row.amount > 0);

    if (!payable.length) {
      return res.status(400).json({ error: 'No hay liquidaciones aprobadas sin pagar' });
    }

    const total = payable.reduce((sum, row) => sum + row.amount, 0);
    const balance = await computeBalance(accountId, req.companyId);
    if (balance < total) {
      return res.status(400).json({
        error: 'Saldo insuficiente',
        message: `La cuenta "${account.name}" no alcanza para pagar todas. Saldo disponible: ${formatPayrollMoney(balance)}. Total a pagar: ${formatPayrollMoney(total)}. No se descontó nada.`
      });
    }

    const createdEntries = [];
    const currentNow = utcNow();
    let runningBalance = balance;

    for (const row of payable) {
      const st = await PayrollSettlement.findOne({ _id: row.st._id, companyId: req.companyId });
      if (!st || st.status !== 'approved' || Number(st.paidAmount || 0) > 0) {
        return res.status(409).json({
          error: 'Una liquidación cambió mientras se pagaba',
          message: createdEntries.length
            ? `Se alcanzaron a pagar ${createdEntries.length} liquidación(es) y el resto se detuvo. Revisa la lista antes de volver a pagar.`
            : 'Una liquidación cambió. No se descontó nada.'
        });
      }

      const amount = Math.round(Math.abs(Number(st.netTotal) || 0));
      if (amount !== row.amount) {
        return res.status(409).json({
          error: 'Una liquidación cambió mientras se pagaba',
          message: createdEntries.length
            ? `Se alcanzaron a pagar ${createdEntries.length} liquidación(es) y el resto se detuvo. Revisa la lista antes de volver a pagar.`
            : 'El neto de una liquidación cambió. No se descontó nada.'
        });
      }

      runningBalance -= amount;
      const entry = await CashFlowEntry.create({
        companyId: req.companyId,
        accountId,
        date: currentNow,
        kind: 'OUT',
        source: 'MANUAL',
        tag: 'SUELDOS',
        sourceRef: String(st._id),
        description: `Pago de nómina: ${st.technicianName || 'Sin nombre'}`,
        amount,
        balanceAfter: runningBalance,
        meta: {
          type: 'PAYROLL',
          category: 'PAYROLL',
          technicianId: st.technicianId,
          technicianName: st.technicianName,
          settlementId: String(st._id),
          batch: true
        }
      });

      st.paidAmount = amount;
      st.paidCashflowId = entry._id;
      st.paidCashflowIds = [...(st.paidCashflowIds || []), entry._id];
      st.status = 'paid';
      await st.save();
      createdEntries.push(entry);
    }

    try {
      await recomputeAccountBalances(req.companyId, accountId);
    } catch (errRecompute) {
      console.error('[payAllApprovedSettlements] Error recalculando balance', errRecompute?.message);
    }
    try {
      await publish(req.companyId, 'cashflow:created', { accountId: String(accountId) });
    } catch {}

    res.json({
      ok: true,
      paidCount: createdEntries.length,
      totalPaid: total,
      accountName: account.name
    });
  } catch (err) {
    res.status(500).json({ error: 'Error al pagar las liquidaciones', message: err.message });
  }
};

export const listSettlements = async (req, res) => {
  try {
    const { periodId, technicianId, technicianName, status } = req.query;
    const filter = { companyId: req.companyId };
    if (periodId) filter.periodId = periodId;
    if (technicianId) filter.technicianId = technicianId;
    if (technicianName) filter.technicianName = String(technicianName).toUpperCase();
    if (status) filter.status = status;
    
    const items = await PayrollSettlement.find(filter).sort({ createdAt: -1 });
    
    // Agregar resumen simple
    const summary = items.reduce((acc, s) => {
      acc.grossTotal += (s.grossTotal || 0);
      acc.deductionsTotal += (s.deductionsTotal || 0);
      acc.netTotal += (s.netTotal || 0);
      return acc;
    }, { grossTotal: 0, deductionsTotal: 0, netTotal: 0 });
    
    res.json({ items, summary });
  } catch (err) {
    res.status(500).json({ error: 'Error al listar liquidaciones', message: err.message });
  }
};

function ensureHB(){
  if (ensureHB._inited) return; ensureHB._inited = true;
  Handlebars.registerHelper('money', (v) => new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(Number(v||0)));
  Handlebars.registerHelper('date', (v, fmt) => { 
    const d = v ? new Date(v) : new Date(); 
    if (fmt === 'iso') return d.toISOString().slice(0, 10);
    if (fmt === 'short') return d.toLocaleDateString('es-CO', { day: '2-digit', month: '2-digit', year: 'numeric' });
    return d.toLocaleString('es-CO'); 
  });
  Handlebars.registerHelper('pad', (v, len = 5) => String(v ?? '').toString().padStart(len, '0'));
  Handlebars.registerHelper('uppercase', (v) => String(v || '').toUpperCase());
  Handlebars.registerHelper('lowercase', (v) => String(v || '').toLowerCase());
}

function escapeHtml(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function buildItemsByType(items = []) {
  const safeItems = Array.isArray(items) ? items.filter(Boolean) : [];
  return {
    earnings: safeItems.filter(i => i.type === 'earning'),
    deductions: safeItems.filter(i => i.type === 'deduction'),
    surcharges: safeItems.filter(i => i.type === 'surcharge')
  };
}

function buildPdfPageStyles() {
  // Estilos “pro” para PDF (A4), con buena tipografía y tablas tipo dashboard.
  return `
    /* Compacto: pensado para 1–2 páginas */
    @page { size: A4; margin: 10mm 8mm; }
    * { box-sizing: border-box; }
    html, body { margin:0; padding:0; }
    body {
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
      color: #0f172a;
      background: #ffffff;
      font-size: 11px;
      line-height: 1.25;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    .doc { width: 100%; }
    .header {
      display:flex; gap:16px; align-items:flex-start; justify-content:space-between;
      padding-bottom: 8px; border-bottom: 1px solid #e2e8f0; margin-bottom: 10px;
    }
    .brand { display:flex; gap:12px; align-items:center; min-width:0; }
    .brand img { height: 30px; width:auto; object-fit:contain; }
    .title { font-size: 16px; font-weight: 800; letter-spacing: .2px; margin: 0; }
    .subtitle { margin: 3px 0 0 0; color: #475569; font-size: 10px; }
    .meta { text-align:right; color:#475569; font-size: 10px; white-space:nowrap; }
    .meta strong { color:#0f172a; }
    .grid { display:grid; grid-template-columns: 2fr 1fr; gap: 10px; margin-bottom: 10px; }
    .card { border: 1px solid #e2e8f0; border-radius: 10px; padding: 8px 10px; background: #ffffff; }
    .card h3 { margin:0 0 8px 0; font-size: 12px; letter-spacing: .6px; text-transform: uppercase; color:#334155; }
    .kv { display:grid; grid-template-columns: 120px 1fr; gap: 5px 10px; font-size: 10px; }
    .k { color:#64748b; }
    .v { color:#0f172a; font-weight: 600; overflow-wrap:anywhere; }
    .totals { display:flex; flex-direction: column; gap: 8px; }
    .total-row { display:flex; justify-content: space-between; gap: 12px; font-size: 12px; }
    .total-row .label { color:#64748b; font-weight:700; }
    .total-row .value { font-weight:800; }
    .total-row.ded .value { color:#b91c1c; }
    .net {
      margin-top: 6px; padding: 8px 10px; border-radius: 10px;
      background: linear-gradient(90deg, rgba(59,130,246,.10), rgba(16,185,129,.12));
      border: 1px solid rgba(59,130,246,.18);
      display:flex; justify-content: space-between; align-items: baseline; gap: 12px;
    }
    .net .label { font-weight: 900; font-size: 12px; }
    .net .value { font-weight: 900; font-size: 16px; color:#047857; }
    .section { margin-top: 10px; }
    .section h2 { margin: 0 0 6px 0; font-size: 11px; letter-spacing: .7px; text-transform: uppercase; color:#334155; display:flex; align-items:center; gap: 8px; }
    .pill { font-size: 10px; font-weight: 800; padding: 2px 8px; border-radius: 999px; border: 1px solid #e2e8f0; color:#334155; background:#f8fafc; }
    table.tbl { width: 100%; border-collapse: collapse; border: 1px solid #e2e8f0; border-radius: 10px; overflow:hidden; }
    .tbl thead th {
      background: #0b1220; color: #e5e7eb; text-align:left; font-size: 10px;
      letter-spacing: .7px; text-transform: uppercase; padding: 6px 8px;
      border-bottom: 1px solid rgba(148,163,184,.25);
    }
    .tbl tbody td { padding: 6px 8px; border-bottom: 1px solid #e2e8f0; vertical-align: top; font-size: 10px; }
    .tbl tbody tr:nth-child(2n) td { background: #f8fafc; }
    .tbl .muted { color:#64748b; font-weight: 600; font-size: 10px; margin-top: 3px; }
    .tbl .right { text-align:right; white-space:nowrap; }
    .tbl .money { font-weight: 900; }
    .tbl .type {
      display:inline-block; font-size: 10px; font-weight: 800; padding: 1px 8px; border-radius: 999px;
      border: 1px solid rgba(148,163,184,.35); background: rgba(148,163,184,.12); color:#0f172a;
    }
    .type.earning { border-color: rgba(16,185,129,.35); background: rgba(16,185,129,.12); color:#065f46; }
    .type.deduction { border-color: rgba(239,68,68,.35); background: rgba(239,68,68,.12); color:#7f1d1d; }
    .type.surcharge { border-color: rgba(245,158,11,.40); background: rgba(245,158,11,.15); color:#78350f; }
    .group {
      border: 1px solid #e2e8f0;
      border-radius: 12px;
      overflow: hidden;
      margin-bottom: 9px;
      background: #ffffff;
    }
    .group-head {
      display:flex;
      align-items:center;
      justify-content:space-between;
      gap: 10px;
      padding: 8px 10px;
      background: linear-gradient(90deg, rgba(79,70,229,.10), rgba(59,130,246,.10));
      border-bottom: 1px solid rgba(148,163,184,.25);
    }
    .group-title {
      font-weight: 900;
      color: #1e293b;
      font-size: 12px;
    }
    .group-meta {
      margin-top: 4px;
      color: #475569;
      font-size: 10px;
      font-weight: 700;
    }
    .group-total {
      font-weight: 900;
      color: #0f172a;
      white-space: nowrap;
    }
    .work-title {
      font-weight: 900;
      color: #0f172a;
    }
    .work-sub {
      margin-top: 3px;
      color:#64748b;
      font-weight: 700;
      font-size: 10px;
    }
    .dot { color:#94a3b8; padding: 0 6px; }
    .sign { margin-top: 14px; display:grid; grid-template-columns: 1fr 1fr; gap: 12px; }
    .sign .box { border: 1px dashed #cbd5e1; border-radius: 10px; padding: 8px 10px; min-height: 56px; }
    .sign .label { font-size: 10px; color:#64748b; margin-top: 26px; border-top: 1px solid #e2e8f0; padding-top: 5px; text-align:center; }
    .footnote { margin-top: 10px; font-size: 10px; color:#64748b; display:flex; justify-content: space-between; gap: 12px; border-top: 1px solid #e2e8f0; padding-top: 8px; }
    /* Evitar cortes feos */
    .card, table, tr, td, th { page-break-inside: avoid; }
  `;
}

function laborItemReceivedAtMs(item) {
  const raw = item?.saleOpenedAt || item?.serviceDate || item?.createdAt || null;
  const dt = raw ? new Date(raw) : null;
  return dt && !Number.isNaN(dt.getTime()) ? dt.getTime() : Number.POSITIVE_INFINITY;
}

function groupReceivedAtMs(group) {
  const items = Array.isArray(group?.items) ? group.items : [];
  if (!items.length) return Number.POSITIVE_INFINITY;
  return Math.min(...items.map(laborItemReceivedAtMs));
}

function compareLaborGroupsByReceivedDate(a, b) {
  const aIsOther = String(a?.label || '') === 'Sin vehículo asociado';
  const bIsOther = String(b?.label || '') === 'Sin vehículo asociado';
  if (aIsOther && !bIsOther) return 1;
  if (!aIsOther && bIsOther) return -1;

  const timeDiff = groupReceivedAtMs(a) - groupReceivedAtMs(b);
  if (timeDiff !== 0) return timeDiff;

  const saleA = Number(a?.saleNumber || a?.items?.[0]?.saleNumber || 0);
  const saleB = Number(b?.saleNumber || b?.items?.[0]?.saleNumber || 0);
  if (saleA !== saleB) return saleA - saleB;

  return String(a?.plate || a?.label || '').localeCompare(String(b?.plate || b?.label || ''), 'es', { sensitivity: 'base' });
}

function buildFallbackPayrollHtml({ context }) {
  const formatMoney = (val) =>
    new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0 }).format(val || 0);

  const company = context.company || {};
  const settlement = context.settlement || {};
  const period = context.period || {};
  const itemsByType = settlement.itemsByType || buildItemsByType(settlement.items || []);

  const renderWorkRow = (i) => {
    const service = String(i.serviceName || '').trim();
    const labor = String(i.laborName || '').trim();
    const vehicleLabel = String(i.vehicleLabel || '').trim();
    const plate = String(i.vehiclePlate || '').trim();
    const sale = i.saleNumber ? `Venta #${i.saleNumber}` : '';
    const percent = Number.isFinite(Number(i.percentValue)) ? Number(i.percentValue) : null;

    const title = service || labor || String(i.name || '').trim() || '-';
    const subtitleParts = [];
    if (percent != null && percent > 0 && percent <= 1000) subtitleParts.push(`${percent}%`);
    if (labor) subtitleParts.push(`MO: ${labor}`);
    if (vehicleLabel) subtitleParts.push(`🚗 ${vehicleLabel}`);
    else if (plate) subtitleParts.push(`🚗 ${plate}`);
    if (sale) subtitleParts.push(sale);
    const notes = String(i.notes || '').trim();
    if (notes) subtitleParts.push(notes);

    const subtitle = subtitleParts.length
      ? `<div class="work-sub">${escapeHtml(subtitleParts.join(' · '))}</div>`
      : '';

    return `
      <tr>
        <td>
          <div class="work-title">${escapeHtml(title)}</div>
          ${subtitle}
        </td>
        <td class="right money">${escapeHtml(formatMoney(i.value || 0))}</td>
      </tr>
    `;
  };

  const groupByPlateAndSale = (items = []) => {
    const list = Array.isArray(items) ? items.filter(Boolean) : [];
    const groups = new Map(); // key -> { plate, saleNumber, items: [] }
    const others = [];

    for (const it of list) {
      const plate = String(it.vehicleLabel || it.vehiclePlate || '').trim();
      const saleNumber = it.saleNumber != null ? String(it.saleNumber).trim() : '';
      if (!plate && !saleNumber) {
        others.push(it);
        continue;
      }
      const key = `${plate}::${saleNumber}`;
      if (!groups.has(key)) groups.set(key, { plate, saleNumber, items: [] });
      groups.get(key).items.push(it);
    }

    // Orden: fecha en que se recibió el vehículo (apertura de la venta), luego número de venta, luego placa
    const sortedGroups = Array.from(groups.values()).sort(compareLaborGroupsByReceivedDate);

    return { groups: sortedGroups, others };
  };

  const renderGroupedSection = (items) => {
    const { groups, others } = groupByPlateAndSale(items);

    const groupHtml = groups
      .map((g) => {
        const total = (g.items || []).reduce((s, x) => s + (Number(x.value) || 0), 0);
        const titleParts = [];
        if (g.saleNumber) titleParts.push(`Venta #${g.saleNumber}`);
        if (g.plate) titleParts.push(`🚗 ${g.plate}`);
        const headTitle = titleParts.length ? titleParts.join('  ·  ') : 'Trabajos';

        return `
          <div class="group">
            <div class="group-head">
              <div>
                <div class="group-title">${escapeHtml(headTitle)}</div>
              </div>
              <div class="group-total">${escapeHtml(formatMoney(total))}</div>
            </div>
            <table class="tbl">
              <thead>
                <tr>
                  <th>Trabajo / detalle</th>
                  <th class="right" style="width:130px">Valor</th>
                </tr>
              </thead>
              <tbody>
                ${(g.items || []).map(renderWorkRow).join('')}
              </tbody>
            </table>
          </div>
        `;
      })
      .join('');

    const othersHtml = others.length
      ? `
        <div class="group">
          <div class="group-head">
            <div>
              <div class="group-title">Otros conceptos</div>
              <div class="group-meta">No asociados a un vehículo/venta</div>
            </div>
            <div class="group-total">${escapeHtml(formatMoney(others.reduce((s, x) => s + (Number(x.value) || 0), 0)))}</div>
          </div>
          <table class="tbl">
            <thead>
              <tr>
                <th>Concepto / detalle</th>
                <th class="right" style="width:130px">Valor</th>
              </tr>
            </thead>
            <tbody>
              ${others.map(renderWorkRow).join('')}
            </tbody>
          </table>
        </div>
      `
      : '';

    return `${groupHtml}${othersHtml}`;
  };

  const periodLabel =
    period.formattedStartDate && period.formattedEndDate
      ? `${period.formattedStartDate} → ${period.formattedEndDate}`
      : '';

  return `
    <div class="doc">
      <div class="header">
        <div class="brand">
          ${company.logoUrl ? `<img src="${escapeHtml(company.logoUrl)}" alt="logo" />` : ''}
          <div>
            <h1 class="title">Comprobante de pago de nómina</h1>
            <p class="subtitle">${escapeHtml(company.name || '')}${periodLabel ? ` · Período: ${escapeHtml(periodLabel)}` : ''}</p>
          </div>
        </div>
        <div class="meta">
          <div><strong>Generado:</strong> ${escapeHtml(context.formattedNow || new Date().toLocaleString('es-CO'))}</div>
          ${period.periodTypeLabel ? `<div><strong>Tipo:</strong> ${escapeHtml(period.periodTypeLabel)}</div>` : ''}
        </div>
      </div>

      <div class="grid">
        <div class="card">
          <h3>Datos del técnico</h3>
          <div class="kv">
            <div class="k">Técnico</div><div class="v">${escapeHtml(settlement.technicianName || '')}</div>
            ${settlement.technicianIdentification ? `<div class="k">Identificación</div><div class="v">${escapeHtml(settlement.technicianIdentification)}</div>` : ''}
            ${periodLabel ? `<div class="k">Período</div><div class="v">${escapeHtml(periodLabel)}</div>` : ''}
          </div>
        </div>
        <div class="card totals">
          <h3>Resumen</h3>
          <div class="total-row">
            <div class="label">Total bruto</div>
            <div class="value">${escapeHtml(settlement.formattedGrossTotal || formatMoney(settlement.grossTotal || 0))}</div>
          </div>
          <div class="total-row ded">
            <div class="label">Descuentos</div>
            <div class="value">-${escapeHtml(settlement.formattedDeductionsTotal || formatMoney(settlement.deductionsTotal || 0))}</div>
          </div>
          <div class="net">
            <div class="label">Neto a pagar</div>
            <div class="value">${escapeHtml(settlement.formattedNetTotal || formatMoney(settlement.netTotal || 0))}</div>
          </div>
        </div>
      </div>

      <div class="section">
        <h2>Ingresos <span class="pill">${itemsByType.earnings.length}</span></h2>
        ${itemsByType.earnings.length ? renderGroupedSection(itemsByType.earnings) : `<div class="card" style="color:#64748b;">Sin ingresos</div>`}
      </div>

      ${itemsByType.surcharges.length ? `
        <div class="section">
          <h2>Recargos <span class="pill">${itemsByType.surcharges.length}</span></h2>
          ${renderGroupedSection(itemsByType.surcharges)}
        </div>
      ` : ''}

      <div class="section">
        <h2>Descuentos <span class="pill">${itemsByType.deductions.length}</span></h2>
        ${itemsByType.deductions.length ? renderGroupedSection(itemsByType.deductions) : `<div class="card" style="color:#64748b;">Sin descuentos</div>`}
      </div>

      <div class="sign">
        <div class="box"><div class="label">Firma del técnico</div></div>
        <div class="box"><div class="label">Firma empresa</div></div>
      </div>

      <div class="footnote">
        <div>${escapeHtml(company.address || '')}</div>
        <div>${escapeHtml(company.email || '')}${company.phone ? ` · ${escapeHtml(company.phone)}` : ''}</div>
      </div>
    </div>
  `;
}

function buildCompactPayrollPdfStyles() {
  return `
    @page { size: Letter; margin: 12mm; }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; }
    body {
      font-family: Arial, sans-serif;
      color: #0f172a;
      background: #fff;
      font-size: 10.5px;
      line-height: 1.32;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    .compact-doc { width: 100%; }
    .head {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: flex-start;
      gap: 12px;
      border-bottom: 1px solid #cbd5e1;
      padding-bottom: 10px;
      margin-bottom: 12px;
    }
    .title { margin: 0; font-size: 16px; font-weight: 800; }
    .subtitle { margin: 3px 0 0 0; color: #475569; font-size: 10px; }
    .pay-card {
      border: 1px solid #111827;
      border-radius: 8px;
      padding: 8px 10px;
      min-width: 200px;
      text-align: right;
      background: #fff;
    }
    .pay-card .k { color: #475569; font-size: 10px; margin-bottom: 3px; }
    .pay-card .v { font-weight: 800; font-size: 18px; color: #065f46; }
    .summary-grid {
      display: grid;
      grid-template-columns: 1fr;
      gap: 8px;
      margin-bottom: 10px;
    }
    .card {
      border: 1px solid #111827;
      border-radius: 8px;
      padding: 8px 10px;
      background: #fff;
    }
    .card-title {
      margin: 0 0 8px 0;
      font-size: 11px;
      font-weight: 800;
      letter-spacing: .04em;
      text-transform: uppercase;
      color: #334155;
    }
    .info-grid {
      display: grid;
      grid-template-columns: 140px 1fr;
      gap: 4px 8px;
    }
    .info-label {
      color: #64748b;
      font-weight: 700;
    }
    .info-value {
      color: #0f172a;
      font-weight: 600;
      overflow-wrap: anywhere;
    }
    .totals-list {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .total-row {
      display: flex;
      justify-content: space-between;
      gap: 12px;
      align-items: baseline;
    }
    .total-row .label {
      color: #475569;
      font-weight: 700;
    }
    .total-row .value {
      font-weight: 800;
      text-align: right;
    }
    .total-row .value.negative { color: #000; }
    .total-row.net {
      margin-top: 2px;
      padding-top: 6px;
      border-top: 1px solid #111827;
    }
    .total-row.net .label,
    .total-row.net .value {
      font-size: 13px;
      font-weight: 900;
    }
    .total-row.net .value { color: #000; }
    .section {
      margin-top: 10px;
    }
    .section-title {
      margin: 0 0 8px 0;
      font-size: 12px;
      font-weight: 800;
      letter-spacing: .04em;
      text-transform: uppercase;
      color: #334155;
    }
    .vehicle-group {
      border: 1px solid #111827;
      border-radius: 8px;
      overflow: hidden;
      margin-bottom: 8px;
      break-inside: avoid;
      page-break-inside: avoid;
      background: #fff;
    }
    .vehicle-head {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 8px;
      padding: 8px 10px;
      background: #fff;
      border-bottom: 1px solid #111827;
    }
    .vehicle-title {
      margin: 0;
      color: #0f172a;
      font-size: 11px;
      font-weight: 800;
    }
    .vehicle-total {
      text-align: right;
      white-space: nowrap;
    }
    .vehicle-total .label {
      color: #64748b;
      font-size: 9px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: .04em;
    }
    .vehicle-total .value {
      display: block;
      margin-top: 0;
      color: #000;
      font-size: 13px;
      font-weight: 900;
    }
    .tbl {
      width: 100%;
      border-collapse: collapse;
      border: 0;
      font-size: 10px;
    }
    .tbl th {
      background: #fff;
      border-bottom: 1px solid #111827;
      text-align: left;
      padding: 6px 8px;
      font-weight: 800;
      color: #111827;
    }
    .tbl td {
      border-bottom: 1px solid #d1d5db;
      padding: 6px 8px;
      vertical-align: top;
    }
    .tbl tbody tr:last-child td {
      border-bottom: 0;
    }
    .cell-title {
      font-weight: 700;
      color: #0f172a;
    }
    .right { text-align: right; white-space: nowrap; }
    .empty-state {
      border: 1px dashed #111827;
      border-radius: 8px;
      padding: 10px 8px;
      text-align: center;
      color: #64748b;
      background: #fff;
    }
    .sign {
      margin-top: 12px;
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px;
    }
    .sign-box {
      border: 1px dashed #111827;
      border-radius: 8px;
      padding: 8px;
      min-height: 52px;
    }
    .sign-line {
      border-top: 1px solid #64748b;
      margin-top: 28px;
      padding-top: 5px;
      text-align: center;
      color: #475569;
      font-size: 9px;
    }
    .muted-note {
      margin-top: 8px;
      color: #64748b;
      font-size: 9px;
    }
    @media print {
      .vehicle-group,
      .card,
      .sign-box {
        break-inside: avoid;
        page-break-inside: avoid;
      }
    }
    @media (max-width: 720px) {
      .summary-grid,
      .sign {
        grid-template-columns: 1fr;
      }
      .pay-card {
        width: 100%;
      }
      .info-grid {
        grid-template-columns: 1fr;
      }
      .vehicle-head,
      .head {
        flex-direction: column;
      }
    }
  `;
}

function buildCompactPayrollPdfHtml({ context }) {
  const settlement = context.settlement || {};
  const company = context.company || {};
  const period = context.period || {};
  const itemsByType = settlement.itemsByType || buildItemsByType(settlement.items || []);
  const formatMoney = (val) =>
    new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0 }).format(val || 0);
  const technicianName = String(settlement.technicianName || '-').trim() || '-';
  const periodLabel = (period.formattedStartDate && period.formattedEndDate)
    ? `${period.formattedStartDate} - ${period.formattedEndDate}`
    : '-';

  const technicianInfo = settlement.technician || {};

  const formatServiceDate = (item) => {
    const raw = item?.saleOpenedAt || item?.serviceDate || item?.createdAt || null;
    if (!raw) return '-';
    const dt = new Date(raw);
    if (Number.isNaN(dt.getTime())) return '-';
    return dt.toLocaleDateString('es-CO', { day: '2-digit', month: '2-digit', year: 'numeric' });
  };

  const isLaborLine = (it) => !!(it && (it.saleId || it.saleNumber || it.vehiclePlate || it.vehicleLabel));
  const laborItems = [...(itemsByType.earnings || []), ...(itemsByType.surcharges || [])]
    .filter((it) => it && isLaborLine(it) && Number(it.value || 0) !== 0);
  const basicIncomeItems = [...(itemsByType.earnings || []), ...(itemsByType.surcharges || [])]
    .filter((it) => it && !isLaborLine(it) && Number(it.value || 0) !== 0);
  const deductionItems = (itemsByType.deductions || []).filter((it) => it && Number(it.value || 0) !== 0);

  let daysWorked = '';
  if (period.startDate && period.endDate) {
    const start = new Date(period.startDate);
    const end = new Date(period.endDate);
    if (!Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime())) {
      const diffTime = Math.abs(end - start);
      daysWorked = String(Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1);
    }
  }

  const laborGroupsMap = new Map();
  for (const item of laborItems) {
    const vehicleName = String(item.vehicleLabel || item.vehiclePlate || '').trim();
    const groupLabel = vehicleName || 'Sin vehículo asociado';
    const groupKey = vehicleName || '__NO_VEHICLE__';
    if (!laborGroupsMap.has(groupKey)) {
      laborGroupsMap.set(groupKey, { label: groupLabel, items: [] });
    }
    laborGroupsMap.get(groupKey).items.push(item);
  }

  const laborGroups = Array.from(laborGroupsMap.values())
    .map((group) => ({
      ...group,
      items: group.items.sort((a, b) => {
        const timeDiff = laborItemReceivedAtMs(a) - laborItemReceivedAtMs(b);
        if (timeDiff !== 0) return timeDiff;
        const saleA = Number(a.saleNumber || 0);
        const saleB = Number(b.saleNumber || 0);
        if (saleA !== saleB) return saleA - saleB;
        return String(a.serviceName || a.laborName || a.name || '').localeCompare(
          String(b.serviceName || b.laborName || b.name || ''),
          'es',
          { sensitivity: 'base' }
        );
      })
    }))
    .sort(compareLaborGroupsByReceivedDate);

  const laborGroupsHtml = laborGroups.length
    ? laborGroups.map((group) => {
        const total = group.items.reduce((sum, item) => sum + (Number(item.value) || 0), 0);
        const rows = group.items.map((item) => {
          const serviceTitle = String(item.serviceName || item.laborName || item.name || '-').trim() || '-';
          return `
            <tr>
              <td style="width: 16%;">${escapeHtml(formatServiceDate(item))}</td>
              <td style="width: 14%;">${escapeHtml(item.saleNumber ? `#${item.saleNumber}` : '-')}</td>
              <td style="width: 50%;">
                <div class="cell-title">${escapeHtml(serviceTitle)}</div>
              </td>
              <td class="right" style="width: 20%; font-weight: 800;">${escapeHtml(formatMoney(item.value || 0))}</td>
            </tr>
          `;
        }).join('');

        return `
          <div class="vehicle-group">
            <div class="vehicle-head">
              <div>
                <div class="vehicle-title">${escapeHtml(group.label)}</div>
              </div>
              <div class="vehicle-total">
                <span class="value">${escapeHtml(formatMoney(total))}</span>
              </div>
            </div>
            <table class="tbl">
              <thead>
                <tr>
                  <th>Día</th>
                  <th>Venta</th>
                  <th>Mano de obra</th>
                  <th class="right">Valor</th>
                </tr>
              </thead>
              <tbody>
                ${rows}
              </tbody>
            </table>
          </div>
        `;
      }).join('')
    : `<div class="empty-state">Sin manos de obra para mostrar en esta liquidación.</div>`;

  const extraIncomeHtml = basicIncomeItems.length
    ? `
      <div class="section">
        <h2 class="section-title">Otros ingresos</h2>
        <table class="tbl">
          <thead>
            <tr>
              <th style="width: 74%;">Concepto</th>
              <th class="right" style="width: 26%;">Valor</th>
            </tr>
          </thead>
          <tbody>
            ${basicIncomeItems.map((it) => `
              <tr>
                <td>${escapeHtml(String(it.name || it.serviceName || it.laborName || 'Ingreso').trim() || 'Ingreso')}</td>
                <td class="right" style="font-weight: 800;">${escapeHtml(formatMoney(it.value || 0))}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `
    : '';

  const deductionsHtml = deductionItems.length
    ? `
      <div class="section">
        <h2 class="section-title">Descuentos</h2>
        <table class="tbl">
          <thead>
            <tr>
              <th style="width: 74%;">Concepto</th>
              <th class="right" style="width: 26%;">Valor</th>
            </tr>
          </thead>
          <tbody>
            ${deductionItems.map((it) => `
              <tr>
                <td>${escapeHtml(String(it.name || 'Descuento').trim() || 'Descuento')}</td>
                <td class="right" style="font-weight: 800;">- ${escapeHtml(formatMoney(it.value || 0))}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `
    : '';

  return `
    <div class="compact-doc">
      <div class="head">
        <div>
          <h1 class="title">Liquidación técnica</h1>
          <p class="subtitle">${escapeHtml(company.name || '')}</p>
          <p class="subtitle"><strong>Técnico:</strong> ${escapeHtml(technicianName)}</p>
          <p class="subtitle"><strong>Período cancelado:</strong> ${escapeHtml(periodLabel)}</p>
        </div>
        <div class="pay-card">
          <div class="k">Valor a pagar</div>
          <div class="v">${escapeHtml(settlement.formattedNetTotal || formatMoney(settlement.netTotal || 0))}</div>
        </div>
      </div>

      <div class="section">
        ${laborGroupsHtml}
      </div>

      ${extraIncomeHtml}
      ${deductionsHtml}

      <div class="sign">
        <div class="sign-box">
          <div class="sign-line">Firma del técnico</div>
        </div>
        <div class="sign-box">
          <div class="sign-line">Firma empresa</div>
        </div>
      </div>
      <div class="muted-note">Documento generado desde nómina en formato carta para conservar el detalle completo de la liquidación.</div>
    </div>
  `;
}

export const printSettlementHtml = async (req, res) => {
  try {
    const { id } = req.params;
    const st = await PayrollSettlement.findOne({ _id: id, companyId: req.companyId }).populate('periodId');
    if(!st) return res.status(404).send('Not found');
    
    const [tpl, company, period] = await Promise.all([
      Template.findOne({ companyId: req.companyId, type: 'payroll', active: true }).sort({ updatedAt: -1 }),
      Company.findOne({ _id: req.companyId }),
      PayrollPeriod.findOne({ _id: st.periodId, companyId: req.companyId })
    ]);
    
    // Preparar contexto completo para el template
    const settlementObj = st.toObject();
    const periodObj = period ? period.toObject() : null;
    
    // Separar items por tipo para facilitar el template
    // Asegurar que siempre sean arrays, incluso si están vacíos
    const itemsByType = {
      earnings: Array.isArray(settlementObj.items) ? settlementObj.items.filter(i => i && i.type === 'earning') : [],
      deductions: Array.isArray(settlementObj.items) ? settlementObj.items.filter(i => i && i.type === 'deduction') : [],
      surcharges: Array.isArray(settlementObj.items) ? settlementObj.items.filter(i => i && i.type === 'surcharge') : []
    };
    
    // Debug: verificar estructura de items
    if (process.env.NODE_ENV !== 'production') {
      console.log('[printSettlementHtml] Items originales:', {
        totalItems: settlementObj.items?.length || 0,
        itemsSample: settlementObj.items?.[0] || null,
        itemsByType: {
          earnings: itemsByType.earnings.length,
          deductions: itemsByType.deductions.length,
          surcharges: itemsByType.surcharges.length
        },
        earningsSample: itemsByType.earnings[0] || null,
        deductionsSample: itemsByType.deductions[0] || null
      });
    }
    
    const context = {
      company: {
        name: company?.name || company?.email || '',
        email: company?.email || '',
        phone: company?.phone || '',
        address: company?.address || '',
        logoUrl: company?.logoUrl || ''
      },
      settlement: {
        ...settlementObj,
        itemsByType, // Agregar items agrupados por tipo
        formattedGrossTotal: new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0 }).format(settlementObj.grossTotal || 0),
        formattedDeductionsTotal: new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0 }).format(settlementObj.deductionsTotal || 0),
        formattedNetTotal: new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0 }).format(settlementObj.netTotal || 0)
      },
      period: periodObj ? {
        ...periodObj,
        formattedStartDate: period.startDate ? new Date(period.startDate).toLocaleDateString('es-CO', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '',
        formattedEndDate: period.endDate ? new Date(period.endDate).toLocaleDateString('es-CO', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '',
        periodTypeLabel: periodObj.periodType === 'monthly' ? 'Mensual' : periodObj.periodType === 'biweekly' ? 'Quincenal' : periodObj.periodType === 'weekly' ? 'Semanal' : periodObj.periodType
      } : null,
      now: new Date(),
      formattedNow: new Date().toLocaleDateString('es-CO', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    };
    
    // Calcular días trabajados y agregar al periodo
    if (context.period && periodObj && periodObj.startDate && periodObj.endDate) {
      const start = new Date(periodObj.startDate);
      const end = new Date(periodObj.endDate);
      const diffTime = Math.abs(end - start);
      context.period.daysWorked = Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1;
    } else if (context.period) {
      context.period.daysWorked = 0;
    }
    
    // Buscar información del técnico desde Company.technicians
    if (settlementObj.technicianName) {
      try {
        const technicians = company?.technicians || [];
        const tech = technicians.find(t => {
          const name = typeof t === 'string' ? t : (t.name || '');
          return String(name).toUpperCase() === String(settlementObj.technicianName).toUpperCase();
        });
        
        if (tech) {
          const techInfo = typeof tech === 'string' 
            ? { name: tech.toUpperCase(), identification: '', basicSalary: null, workHoursPerMonth: null, basicSalaryPerDay: null, contractType: '' }
            : {
                name: String(tech.name || '').toUpperCase(),
                identification: String(tech.identification || '').trim(),
                basicSalary: tech.basicSalary !== undefined && tech.basicSalary !== null ? Number(tech.basicSalary) : null,
                workHoursPerMonth: tech.workHoursPerMonth !== undefined && tech.workHoursPerMonth !== null ? Number(tech.workHoursPerMonth) : null,
                basicSalaryPerDay: tech.basicSalaryPerDay !== undefined && tech.basicSalaryPerDay !== null ? Number(tech.basicSalaryPerDay) : null,
                contractType: String(tech.contractType || '').trim()
              };
          
          context.settlement.technician = techInfo;
          if (techInfo.identification) {
            context.settlement.technicianIdentification = techInfo.identification;
          }
        }
      } catch (e) {
        console.warn('Error al buscar información del técnico:', e.message);
      }
    }
    
    // Asegurar que technicianIdentification esté disponible
    if (!context.settlement.technicianIdentification) {
      context.settlement.technicianIdentification = settlementObj.technicianIdentification || '';
    }
    
    // Debug: verificar que los items se estén pasando correctamente
    if (process.env.NODE_ENV !== 'production') {
      console.log('[printSettlementHtml] Items por tipo:', {
        earnings: itemsByType.earnings?.length || 0,
        deductions: itemsByType.deductions?.length || 0,
        surcharges: itemsByType.surcharges?.length || 0,
        earningsItems: itemsByType.earnings,
        deductionsItems: itemsByType.deductions
      });
    }
    
    let html = '';
    let css = '';
    if (tpl) {
      ensureHB();
      try {
        // Log del contexto para debug
        if (process.env.NODE_ENV !== 'production') {
          console.log('[printSettlementHtml] Renderizando template con contexto:', {
            hasItemsByType: !!context.settlement.itemsByType,
            earningsCount: context.settlement.itemsByType?.earnings?.length || 0,
            deductionsCount: context.settlement.itemsByType?.deductions?.length || 0,
            earningsSample: context.settlement.itemsByType?.earnings?.[0] || null,
            deductionsSample: context.settlement.itemsByType?.deductions?.[0] || null
          });
        }
        html = Handlebars.compile(tpl.contentHtml||'')(context);
        css = tpl.contentCss || '';
        
        // Log del HTML generado para debug
        if (process.env.NODE_ENV !== 'production') {
          console.log('[printSettlementHtml] HTML generado, longitud:', html.length);
          console.log('[printSettlementHtml] HTML contiene {{#each earnings}}:', html.includes('{{#each') && html.includes('earnings'));
          console.log('[printSettlementHtml] HTML contiene {{#each deductions}}:', html.includes('{{#each') && html.includes('deductions'));
        }
      } catch(e){ 
        console.error('Template error:', e);
        console.error('Template error stack:', e.stack);
        html = `<!-- template error: ${e.message} --><div style="padding:20px;color:red;">Error al renderizar template: ${e.message}</div>`; 
      }
    } else {
      // Fallback HTML completo optimizado para media carta con todos los datos
      const formatMoney = (val) => new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0 }).format(val || 0);
      
      // Calcular días trabajados
      let daysWorked = 0;
      if (periodObj && periodObj.startDate && periodObj.endDate) {
        const start = new Date(periodObj.startDate);
        const end = new Date(periodObj.endDate);
        const diffTime = Math.abs(end - start);
        daysWorked = Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1;
      }
      
      // Obtener información del técnico desde el contexto
      const technicianInfo = context.settlement.technician || {};
      const technicianName = context.settlement.technicianName || settlementObj.technicianName || '';
      const technicianIdentification = context.settlement.technicianIdentification || settlementObj.technicianIdentification || '';
      
      // Filas de ingresos con formato correcto (2 columnas: DESCRIPCIÓN y VALOR)
      const earningsRows = itemsByType.earnings && itemsByType.earnings.length > 0
        ? itemsByType.earnings.map(i => `<tr><td style="text-align:left;padding:3px 4px;word-wrap:break-word;border:1px solid #000;">${String(i.name || '').trim() || '-'}</td><td style="text-align:right;padding:3px 4px;word-wrap:break-word;border:1px solid #000;">${formatMoney(i.value || 0)}</td></tr>`).join('')
        : '<tr><td colspan="2" style="text-align:center;padding:8px;color:#666;border:1px solid #000;">Sin ingresos</td></tr>';
      
      // Filas de descuentos con formato correcto (2 columnas: DESCRIPCIÓN y VALOR)
      const deductionsRows = itemsByType.deductions && itemsByType.deductions.length > 0
        ? itemsByType.deductions.map(i => `<tr><td style="text-align:left;padding:3px 4px;word-wrap:break-word;border:1px solid #000;">${String(i.name || '').trim() || '-'}</td><td style="text-align:right;padding:3px 4px;word-wrap:break-word;border:1px solid #000;">${formatMoney(i.value || 0)}</td></tr>`).join('')
        : '<tr><td colspan="2" style="text-align:center;padding:8px;color:#666;border:1px solid #000;">Sin descuentos</td></tr>';
      
      const periodRange = periodObj ? `${context.period.formattedStartDate} A ${context.period.formattedEndDate}` : '';
      
      html = `
        <div style="width:100%;max-width:100%;margin:0;padding:0;font-family:Arial,sans-serif;font-size:9px;line-height:1.2;box-sizing:border-box;">
          <!-- Logo/Header -->
          ${context.company.logoUrl ? `<div style="text-align:center;margin-bottom:8px;"><img src="${context.company.logoUrl}" alt="${context.company.name}" style="max-height:50px;max-width:120px;object-fit:contain;" /></div>` : ''}
          
          <!-- Información del empleado (izquierda) y resumen (derecha) -->
          <div style="display:flex;justify-content:space-between;margin-bottom:8px;gap:8px;">
            <!-- Datos del empleado -->
            <div style="flex:1;border:2px solid #000;padding:4px;">
              <table style="width:100%;border-collapse:collapse;font-size:9px;">
                <tr><td style="border:1px solid #000;padding:2px;font-weight:bold;width:40%;word-wrap:break-word;">NOMBRE:</td><td style="border:1px solid #000;padding:2px;word-wrap:break-word;">${technicianName}</td></tr>
                <tr><td style="border:1px solid #000;padding:2px;font-weight:bold;word-wrap:break-word;">CÉDULA:</td><td style="border:1px solid #000;padding:2px;word-wrap:break-word;">${technicianIdentification}</td></tr>
                <tr><td style="border:1px solid #000;padding:2px;font-weight:bold;word-wrap:break-word;">PERIODO:</td><td style="border:1px solid #000;padding:2px;word-wrap:break-word;">${periodRange}</td></tr>
                <tr><td style="border:1px solid #000;padding:2px;font-weight:bold;word-wrap:break-word;">SALARIO BÁSICO ($/MES):</td><td style="border:1px solid #000;padding:2px;word-wrap:break-word;">${technicianInfo.basicSalary ? formatMoney(technicianInfo.basicSalary) : ''}</td></tr>
                <tr><td style="border:1px solid #000;padding:2px;font-weight:bold;word-wrap:break-word;">HORAS TRABAJO MES:</td><td style="border:1px solid #000;padding:2px;word-wrap:break-word;">${technicianInfo.workHoursPerMonth || ''}</td></tr>
                <tr><td style="border:1px solid #000;padding:2px;font-weight:bold;word-wrap:break-word;">SALARIO BÁSICO (DÍA):</td><td style="border:1px solid #000;padding:2px;word-wrap:break-word;">${technicianInfo.basicSalaryPerDay ? formatMoney(technicianInfo.basicSalaryPerDay) : ''}</td></tr>
                <tr><td style="border:1px solid #000;padding:2px;font-weight:bold;word-wrap:break-word;">TIPO CONTRATO:</td><td style="border:1px solid #000;padding:2px;word-wrap:break-word;">${technicianInfo.contractType || ''}</td></tr>
              </table>
            </div>
            
            <!-- Resumen (derecha) -->
            <div style="border:2px solid #000;padding:6px;text-align:center;min-width:180px;">
              <div style="margin-bottom:8px;">
                <div style="font-weight:bold;font-size:9px;margin-bottom:3px;">DÍAS TRABAJADOS</div>
                <div style="font-size:16px;font-weight:bold;">${daysWorked}</div>
              </div>
              <div style="border-top:1px solid #000;padding-top:6px;">
                <div style="font-weight:bold;font-size:9px;margin-bottom:3px;">TOTAL NETO</div>
                <div style="font-size:14px;font-weight:bold;word-wrap:break-word;">${context.settlement.formattedNetTotal}</div>
              </div>
            </div>
          </div>
          
          <!-- Tablas de ingresos y descuentos lado a lado -->
          <div style="display:flex;justify-content:space-between;gap:8px;margin-bottom:8px;">
            <!-- Tabla de ingresos -->
            <div style="flex:1;border:2px solid #000;">
              <table class="payroll-earnings-table" style="width:100%;border-collapse:collapse;border-spacing:0;table-layout:fixed;font-size:9px;">
                <thead>
                  <tr>
                    <th style="border:2px solid #000;padding:3px 2px;font-weight:bold;text-align:center;width:60%;word-wrap:break-word;">DESCRIPCIÓN</th>
                    <th style="border:2px solid #000;padding:3px 2px;font-weight:bold;text-align:center;width:40%;word-wrap:break-word;">VALOR</th>
                  </tr>
                </thead>
                <tbody>
                  ${earningsRows}
                </tbody>
                <tfoot>
                  <tr>
                    <td style="font-weight:bold;border-top:2px solid #000;padding:4px 2px;border:1px solid #000;">TOTAL INGRESOS:</td>
                    <td style="font-weight:bold;text-align:right;border-top:2px solid #000;padding:4px 4px 4px 2px;border:1px solid #000;">${context.settlement.formattedGrossTotal}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            
            <!-- Tabla de descuentos -->
            <div style="flex:1;border:2px solid #000;">
              <table class="payroll-deductions-table" style="width:100%;border-collapse:collapse;border-spacing:0;table-layout:fixed;font-size:9px;">
                <thead>
                  <tr>
                    <th style="border:2px solid #000;padding:3px 2px;font-weight:bold;text-align:center;width:60%;word-wrap:break-word;">DESCRIPCIÓN</th>
                    <th style="border:2px solid #000;padding:3px 2px;font-weight:bold;text-align:center;width:40%;word-wrap:break-word;">VALOR</th>
                  </tr>
                </thead>
                <tbody>
                  ${deductionsRows}
                </tbody>
                <tfoot>
                  <tr>
                    <td style="font-weight:bold;border-top:2px solid #000;padding:4px 2px;border:1px solid #000;">TOTAL DESCUENTOS:</td>
                    <td style="font-weight:bold;text-align:right;border-top:2px solid #000;padding:4px 4px 4px 2px;border:1px solid #000;">${context.settlement.formattedDeductionsTotal}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
          
          <!-- Sección de firma -->
          <div style="display:flex;justify-content:space-between;gap:8px;margin-top:8px;">
            <div style="flex:1;border:2px solid #000;padding:6px;text-align:center;max-width:250px;">
              <div style="font-weight:bold;font-size:10px;margin-bottom:8px;">RECIBÍ A SATISFACCIÓN</div>
              <div style="border-top:1px solid #000;margin-top:4px;height:40px;text-align:center;padding-top:2px;font-size:8px;color:#666;">Firma del empleado</div>
            </div>
            <div style="flex:1;border:2px solid #000;padding:6px;text-align:center;max-width:250px;">
              <div style="font-weight:bold;text-align:center;margin-bottom:8px;font-size:9px;">FIRMA DE EMPRESA</div>
              <div style="border-top:1px solid #000;margin-top:4px;height:40px;text-align:center;padding-top:2px;font-size:8px;color:#666;">Firma y sello</div>
              <div style="margin-top:4px;text-align:center;font-size:8px;">${context.company.name}</div>
            </div>
          </div>
        </div>`;
      css = `
        .payroll-earnings-table td, .payroll-deductions-table td {
          border:1px solid #000 !important;
          word-wrap:break-word !important;
          overflow-wrap:break-word !important;
        }
        .payroll-earnings-table th, .payroll-deductions-table th {
          border:2px solid #000 !important;
          word-wrap:break-word !important;
        }
      `;
    }
    // Agregar estilos para tamaño carta y encoding UTF-8 con mejoras para PDF
    const pageStyles = `
      @page {
        size: 8.5in 11in; /* Carta */
        margin: 0.5in;
      }
      @media print {
        body {
          margin: 0;
          padding: 0;
        }
        * {
          -webkit-print-color-adjust: exact !important;
          print-color-adjust: exact !important;
        }
      }
      body {
        font-family: Arial, sans-serif;
        margin: 0;
        padding: 0;
        font-size: 10px;
        line-height: 1.2;
      }
      /* Estilos mejorados para tablas de nómina */
      .payroll-earnings-table,
      .payroll-deductions-table {
        width: 100% !important;
        border-collapse: collapse !important;
        border-spacing: 0 !important;
        border: 2px solid #000 !important;
        margin: 0 !important;
        table-layout: fixed !important;
        font-size: 9px !important;
      }
      .payroll-earnings-table th,
      .payroll-deductions-table th {
        border: 2px solid #000 !important;
        padding: 3px 2px !important;
        font-weight: bold !important;
        color: #000 !important;
        background: white !important;
        text-align: center !important;
        font-size: 9px !important;
        word-wrap: break-word !important;
        overflow-wrap: break-word !important;
        overflow: hidden !important;
        max-width: 0 !important;
      }
      .payroll-earnings-table td,
      .payroll-deductions-table td {
        border: 1px solid #000 !important;
        padding: 2px 2px !important;
        color: #000 !important;
        font-size: 9px !important;
        text-align: center !important;
        word-wrap: break-word !important;
        overflow-wrap: break-word !important;
        overflow: hidden !important;
        vertical-align: top !important;
        max-width: 0 !important;
      }
      .payroll-earnings-table td:first-child,
      .payroll-deductions-table td:first-child {
        text-align: left !important;
        padding-left: 4px !important;
      }
      /* Asegurar que los textos no se salgan */
      table td, table th {
        word-wrap: break-word !important;
        overflow-wrap: break-word !important;
        max-width: 0 !important;
      }
      /* Asegurar anchos de columna específicos para tablas de nómina (2 columnas) */
      .payroll-earnings-table th:nth-child(1),
      .payroll-earnings-table td:nth-child(1) {
        width: 60% !important;
      }
      .payroll-earnings-table th:nth-child(2),
      .payroll-earnings-table td:nth-child(2) {
        width: 40% !important;
      }
      .payroll-deductions-table th:nth-child(1),
      .payroll-deductions-table td:nth-child(1) {
        width: 60% !important;
      }
      .payroll-deductions-table th:nth-child(2),
      .payroll-deductions-table td:nth-child(2) {
        width: 40% !important;
      }
      /* Estilos para tfoot */
      .payroll-earnings-table tfoot,
      .payroll-deductions-table tfoot {
        display: table-footer-group !important;
      }
      .payroll-earnings-table tfoot td,
      .payroll-deductions-table tfoot td {
        border-top: 2px solid #000 !important;
        font-weight: bold !important;
        padding: 4px 2px !important;
      }
      /* Reducir márgenes y espaciado */
      * {
        box-sizing: border-box !important;
      }
      div {
        margin: 0 !important;
        padding: 0 !important;
      }
      /* Ajustar contenedores principales */
      .tpl-element {
        margin: 0 !important;
        padding: 0 !important;
      }
      /* Asegurar que el contenido quepa en media carta */
      body > div {
        width: 100% !important;
        max-width: 100% !important;
        padding: 4px !important;
        margin: 0 !important;
      }
      /* Reducir espaciado entre secciones */
      div[style*="margin-bottom"] {
        margin-bottom: 4px !important;
      }
      div[style*="margin-top"] {
        margin-top: 2px !important;
      }
      /* Asegurar que las tablas se muestren correctamente */
      table {
        page-break-inside: avoid !important;
      }
      /* Reducir altura de filas de tabla */
      tr {
        height: auto !important;
        min-height: 0 !important;
      }
      td, th {
        line-height: 1.1 !important;
        padding: 2px 3px !important;
      }
    `;
    
    // Asegurar que el HTML tenga un contenedor principal si no lo tiene
    if (!html.includes('<div') || (!html.trim().startsWith('<div') && !html.trim().startsWith('<'))) {
      html = `<div style="width:100%;max-width:100%;margin:0;padding:0;font-family:Arial,sans-serif;font-size:9px;line-height:1.2;box-sizing:border-box;">${html}</div>`;
    }
    
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${pageStyles}${css}</style></head><body>${html}</body></html>`);
  } catch (err) {
    console.error('Error in printSettlementHtml:', err);
    res.status(500).send(`<html><body><h1>Error</h1><p>${err.message}</p></body></html>`);
  }
};

export const generateSettlementPdf = async (req, res) => {
  try {
    const { id } = req.params;
    const st = await PayrollSettlement.findOne({ _id: id, companyId: req.companyId }).populate('periodId');
    if(!st) return res.status(404).json({ error: 'Settlement not found' });
    
    // Reutilizar lógica de datos, pero generar PDF real desde HTML (Chromium)
    const [company, period] = await Promise.all([
      Company.findOne({ _id: req.companyId }),
      PayrollPeriod.findOne({ _id: st.periodId, companyId: req.companyId })
    ]);

    const settlementObj = st.toObject();
    const periodObj = period ? period.toObject() : null;
    const itemsByType = buildItemsByType(settlementObj.items);

    const context = {
      company: {
        name: company?.name || company?.email || '',
        email: company?.email || '',
        phone: company?.phone || '',
        address: company?.address || '',
        logoUrl: company?.logoUrl || ''
      },
      settlement: {
        ...settlementObj,
        itemsByType,
        formattedGrossTotal: new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0 }).format(settlementObj.grossTotal || 0),
        formattedDeductionsTotal: new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0 }).format(settlementObj.deductionsTotal || 0),
        formattedNetTotal: new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0 }).format(settlementObj.netTotal || 0)
      },
      period: periodObj ? {
        ...periodObj,
        formattedStartDate: period.startDate ? new Date(period.startDate).toLocaleDateString('es-CO', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '',
        formattedEndDate: period.endDate ? new Date(period.endDate).toLocaleDateString('es-CO', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '',
        periodTypeLabel: periodObj.periodType === 'monthly' ? 'Mensual' : periodObj.periodType === 'biweekly' ? 'Quincenal' : periodObj.periodType === 'weekly' ? 'Semanal' : periodObj.periodType
      } : null,
      now: new Date(),
      formattedNow: new Date().toLocaleString('es-CO', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    };

    const htmlBody = buildCompactPayrollPdfHtml({ context });
    const pageStyles = buildCompactPayrollPdfStyles();
    const htmlDoc = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${pageStyles}</style></head><body>${htmlBody}</body></html>`;

    try {
      const pdfBuffer = await htmlToPdfBuffer(htmlDoc, {
        format: 'Letter',
        preferCSSPageSize: true,
        printBackground: true,
        margin: { top: '12mm', right: '12mm', bottom: '12mm', left: '12mm' },
        displayHeaderFooter: false,
        scale: 1
      });

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="comprobante_nomina_${String(st._id)}.pdf"`);
      return res.status(200).end(pdfBuffer);
    } catch (pdfErr) {
      // Fallback duro: PDFKit (si Chromium no está disponible)
      console.error('[generateSettlementPdf] HTML->PDF falló, usando fallback PDFKit:', pdfErr?.message || pdfErr);
    }

    // ===== Fallback PDFKit (básico, pero siempre funciona) =====
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="comprobante_nomina_${String(st._id)}.pdf"`);

    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    doc.pipe(res);

    const formatMoney = (val) => new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0 }).format(val || 0);
    doc.fontSize(18).font('Helvetica-Bold').text('COMPROBANTE DE PAGO DE NÓMINA', { align: 'center' });
    doc.moveDown(1);
    doc.fontSize(10).font('Helvetica');
    doc.text(`Empresa: ${context.company.name}`, { align: 'left' });
    doc.text(`Técnico: ${settlementObj.technicianName || ''}`, { align: 'left' });
    if (periodObj) doc.text(`Período: ${context.period.formattedStartDate} → ${context.period.formattedEndDate}`, { align: 'left' });
    doc.text(`Generado: ${context.formattedNow}`, { align: 'left' });
    doc.moveDown(1);

    const printSection = (title, rows) => {
      if (!rows.length) return;
      doc.fontSize(12).font('Helvetica-Bold').text(title, { underline: true });
      doc.moveDown(0.3);
      doc.fontSize(10).font('Helvetica');
      rows.forEach(i => {
        doc.text(`${String(i.name || '').slice(0, 70)}  ${formatMoney(i.value || 0)}`, { align: 'left' });
      });
      doc.moveDown(0.7);
    };

    printSection('INGRESOS', itemsByType.earnings);
    printSection('RECARGOS', itemsByType.surcharges);
    printSection('DESCUENTOS', itemsByType.deductions);

    doc.moveDown(0.2);
    doc.fontSize(11).font('Helvetica');
    doc.text(`Total bruto: ${formatMoney(settlementObj.grossTotal || 0)}`, { align: 'right' });
    doc.text(`Total descuentos: ${formatMoney(settlementObj.deductionsTotal || 0)}`, { align: 'right' });
    doc.moveDown(0.2);
    doc.fontSize(14).font('Helvetica-Bold');
    doc.text(`Neto a pagar: ${formatMoney(settlementObj.netTotal || 0)}`, { align: 'right' });

    doc.end();
  } catch (err) {
    console.error('Error in generateSettlementPdf:', err);
    res.status(500).json({ error: 'Error al generar PDF', message: err.message });
  }
};


