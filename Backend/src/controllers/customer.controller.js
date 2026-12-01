import mongoose from 'mongoose';
import CustomerProfile from '../models/CustomerProfile.js';
import VehicleServiceSchedule from '../models/VehicleServiceSchedule.js';
import Sale from '../models/Sale.js';
import Note from '../models/Note.js';
import { logger } from '../lib/logger.js';

/**
 * Buscar cliente por placa (uso corporativo)
 * GET /api/v1/customers/:companyId/search?plate=ABC123
 */
export const searchCustomerByPlate = async (req, res) => {
  try {
    const { companyId } = req;
    const { plate } = req.query;

    if (!companyId) {
      return res.status(400).json({ error: 'companyId requerido' });
    }

    if (!plate) {
      return res.status(400).json({ error: 'Placa es requerida' });
    }

    const plateUpper = String(plate).trim().toUpperCase();

    // Buscar perfil del cliente
    const profile = await CustomerProfile.findOne({
      companyId,
      plate: plateUpper
    }).lean();

    if (!profile) {
      return res.status(404).json({ error: 'Cliente no encontrado' });
    }

    res.json({
      customer: {
        plate: profile.plate,
        customer: {
          name: profile.customer?.name || '',
          phone: profile.customer?.phone || '',
          email: profile.customer?.email || '',
          idNumber: profile.customer?.idNumber || ''
        },
        vehicle: {
          brand: profile.vehicle?.brand || '',
          line: profile.vehicle?.line || '',
          engine: profile.vehicle?.engine || '',
          year: profile.vehicle?.year || null,
          mileage: profile.vehicle?.mileage || null,
          vehicleId: profile.vehicle?.vehicleId || null
        }
      }
    });
  } catch (error) {
    logger.error('[customer.searchByPlate] Error', { error: error.message, stack: error.stack });
    res.status(500).json({ error: 'Error al buscar cliente' });
  }
};

/**
 * Historial completo de un cliente por placa: perfil, ventas cerradas y notas
 * GET /api/v1/customers/:plate/history
 */
export const getCustomerHistory = async (req, res) => {
  try {
    const { companyId } = req;
    const plateUpper = String(req.params.plate || '').trim().toUpperCase();

    if (!companyId) {
      return res.status(400).json({ error: 'companyId requerido' });
    }
    if (!plateUpper) {
      return res.status(400).json({ error: 'Placa es requerida' });
    }

    const [profile, sales, notes] = await Promise.all([
      CustomerProfile.findOne({ companyId, plate: plateUpper }).lean(),
      Sale.find({ companyId, 'vehicle.plate': plateUpper, status: 'closed' })
        .select('number name closedAt createdAt customer vehicle items subtotal tax discount total notes specialNotes technician closingTechnician initialTechnician')
        .sort({ closedAt: -1, createdAt: -1 })
        .limit(1000)
        .lean(),
      Note.find({ companyId, plate: plateUpper })
        .select('type text amount responsible technician createdAt')
        .sort({ createdAt: -1 })
        .limit(500)
        .lean()
    ]);

    if (!profile && sales.length === 0 && notes.length === 0) {
      return res.status(404).json({ error: 'No hay registros para esta placa' });
    }

    const latestSale = sales[0] || null;
    const lastMileage = profile?.vehicle?.mileage || sales.find((s) => s.vehicle?.mileage)?.vehicle?.mileage || null;
    const vehicleSource = profile?.vehicle || latestSale?.vehicle || {};
    const customerSource = profile?.customer || latestSale?.customer || {};
    const visitDates = sales.map((s) => s.closedAt || s.createdAt).filter(Boolean);

    res.json({
      plate: plateUpper,
      customer: {
        name: customerSource.name || '',
        phone: customerSource.phone || '',
        email: customerSource.email || '',
        idNumber: customerSource.idNumber || '',
        address: customerSource.address || ''
      },
      vehicle: {
        brand: vehicleSource.brand || '',
        line: vehicleSource.line || '',
        engine: vehicleSource.engine || '',
        year: vehicleSource.year || null,
        lastMileage
      },
      summary: {
        totalVisits: sales.length,
        totalAmount: sales.reduce((sum, s) => sum + (Number(s.total) || 0), 0),
        firstVisit: visitDates.length ? visitDates[visitDates.length - 1] : null,
        lastVisit: visitDates.length ? visitDates[0] : null,
        totalNotes: notes.length
      },
      sales: sales.map((s) => ({
        id: s._id,
        number: s.number || null,
        date: s.closedAt || s.createdAt,
        mileage: s.vehicle?.mileage || null,
        technician: s.closingTechnician || s.technician || s.initialTechnician || '',
        items: (s.items || []).map((it) => ({
          source: it.source,
          sku: it.sku || '',
          name: it.name || '',
          qty: it.qty || 0,
          unitPrice: it.unitPrice || 0,
          total: it.total || 0,
          isComboChild: String(it.sku || '').toUpperCase().startsWith('CP-')
        })),
        subtotal: s.subtotal || 0,
        tax: s.tax || 0,
        discount: s.discount || null,
        total: s.total || 0,
        notes: s.notes || '',
        specialNotes: s.specialNotes || []
      })),
      notes: notes.map((n) => ({
        id: n._id,
        type: n.type,
        text: n.text || '',
        amount: n.amount || 0,
        responsible: n.responsible || '',
        technician: n.technician || '',
        date: n.createdAt
      }))
    });
  } catch (error) {
    logger.error('[customer.history] Error', { error: error.message, stack: error.stack });
    res.status(500).json({ error: 'Error al obtener historial del cliente' });
  }
};

/**
 * Obtener planilla de servicios por placa (uso corporativo, sin autenticación de cliente)
 * GET /api/v1/customers/:companyId/:plate/schedule
 */
export const getCustomerSchedule = async (req, res) => {
  try {
    const { companyId } = req;
    const { plate } = req.params;

    if (!companyId) {
      return res.status(400).json({ error: 'companyId requerido' });
    }

    if (!plate) {
      return res.status(400).json({ error: 'Placa es requerida' });
    }

    const plateUpper = String(plate).trim().toUpperCase();

    // Buscar perfil del cliente
    const profile = await CustomerProfile.findOne({
      companyId,
      plate: plateUpper
    }).lean();

    if (!profile) {
      return res.status(404).json({ error: 'Cliente no encontrado' });
    }

    // Obtener vehicleId del perfil
    const vehicleId = profile.vehicle?.vehicleId;
    if (!vehicleId || !mongoose.Types.ObjectId.isValid(vehicleId)) {
      return res.json({
        vehicle: {
          plate: profile.plate,
          brand: profile.vehicle?.brand || '',
          line: profile.vehicle?.line || '',
          engine: profile.vehicle?.engine || '',
          year: profile.vehicle?.year || null
        },
        schedule: {
          currentMileage: profile.vehicle?.mileage || null,
          mileageUpdatedAt: profile.updatedAt,
          services: [],
          notes: 'Planilla no configurada. Contacte al administrador para configurar los servicios de mantenimiento.'
        }
      });
    }

    // Buscar planilla del vehículo
    const schedule = await VehicleServiceSchedule.findOne({
      companyId,
      vehicleId: new mongoose.Types.ObjectId(vehicleId)
    });

    if (!schedule) {
      return res.json({
        vehicle: {
          plate: profile.plate,
          brand: profile.vehicle?.brand || '',
          line: profile.vehicle?.line || '',
          engine: profile.vehicle?.engine || '',
          year: profile.vehicle?.year || null
        },
        schedule: {
          currentMileage: profile.vehicle?.mileage || null,
          mileageUpdatedAt: profile.updatedAt,
          services: [],
          notes: 'Planilla no configurada. Contacte al administrador para configurar los servicios de mantenimiento.'
        }
      });
    }

    // Obtener kilometraje actual del cliente
    const currentMileage = profile.vehicle?.mileage || null;
    
    // Obtener historial de servicios del cliente
    const serviceHistory = (profile.serviceHistory || []).map(h => ({
      serviceKey: h.serviceKey,
      lastPerformedMileage: h.lastPerformedMileage,
      lastPerformedDate: h.lastPerformedDate
    }));

    // Calcular servicios con datos del cliente
    const servicesWithCustomerData = schedule.calculateServicesForCustomer(currentMileage, serviceHistory);

    res.json({
      vehicle: {
        plate: profile.plate,
        brand: profile.vehicle?.brand || '',
        line: profile.vehicle?.line || '',
        engine: profile.vehicle?.engine || '',
        year: profile.vehicle?.year || null
      },
      schedule: {
        currentMileage: currentMileage,
        mileageUpdatedAt: profile.updatedAt,
        services: servicesWithCustomerData.map((s, index) => ({
          id: schedule.services[index]?._id || s._id || index.toString(),
          serviceName: s.serviceName,
          serviceKey: s.serviceKey,
          system: s.system || '',
          mileageInterval: s.mileageInterval,
          mileageIntervalMax: s.mileageIntervalMax || null,
          monthsInterval: s.monthsInterval || 0,
          lastPerformedMileage: s.lastPerformedMileage,
          lastPerformedDate: s.lastPerformedDate,
          nextDueMileage: s.nextDueMileage,
          nextDueDate: s.nextDueDate,
          status: s.status,
          notes: s.notes || ''
        })),
        notes: schedule.notes
      }
    });
  } catch (error) {
    logger.error('[customer.getSchedule] Error', { error: error.message, stack: error.stack });
    res.status(500).json({ error: 'Error al obtener planilla de servicios' });
  }
};

/**
 * Listar clientes por placa (para administración)
 * GET /api/v1/customers/list?search=...
 */
export const listCustomers = async (req, res) => {
  try {
    const { companyId } = req;
    const { search = '', limit = 50, page = 1 } = req.query;

    if (!companyId) {
      return res.status(400).json({ error: 'companyId requerido' });
    }

    const searchTerm = String(search).trim();
    const limitNum = Math.min(Number(limit) || 50, 500); // Aumentado el límite máximo a 500
    const pageNum = Math.max(Number(page) || 1, 1);
    const skip = (pageNum - 1) * limitNum;

    // Construir query
    const query = { companyId };
    
    if (searchTerm) {
      query.$or = [
        { plate: { $regex: searchTerm, $options: 'i' } },
        { 'customer.name': { $regex: searchTerm, $options: 'i' } },
        { 'customer.phone': { $regex: searchTerm, $options: 'i' } },
        { 'customer.idNumber': { $regex: searchTerm, $options: 'i' } }
      ];
    }

    // Obtener clientes
    const [customers, total] = await Promise.all([
      CustomerProfile.find(query)
        .select('plate customer.name customer.phone vehicle.brand vehicle.line vehicle.engine vehicle.year vehicle.mileage updatedAt')
        .sort({ plate: 1 })
        .skip(skip)
        .limit(limitNum)
        .lean(),
      CustomerProfile.countDocuments(query)
    ]);

    res.json({
      customers: customers.map(c => ({
        plate: c.plate,
        updatedAt: c.updatedAt || null,
        customer: {
          name: c.customer?.name || '',
          phone: c.customer?.phone || ''
        },
        vehicle: {
          brand: c.vehicle?.brand || '',
          line: c.vehicle?.line || '',
          engine: c.vehicle?.engine || '',
          year: c.vehicle?.year || null,
          mileage: c.vehicle?.mileage || null
        }
      })),
      pagination: {
        total,
        page: pageNum,
        limit: limitNum,
        pages: Math.ceil(total / limitNum)
      }
    });
  } catch (error) {
    logger.error('[customer.list] Error', { error: error.message, stack: error.stack });
    res.status(500).json({ error: 'Error al listar clientes' });
  }
};

