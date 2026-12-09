import { Router } from 'express';
import Company from '../models/Company.js';
import TechnicianConfig from '../models/TechnicianConfig.js';
import { authCompany } from '../middlewares/auth.js';
import { CUSTOMER_PORTAL_KEYS, sanitizeCustomerPortalConfig } from '../lib/customerPortal.js';

const router = Router();
const DEFAULT_APPOINTMENT_COLOR = '#2563EB';
const isValidHexColor = (value) => /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/.test(String(value || '').trim());

/**
 * Empresa donde viven los técnicos (documento Company.technicians).
 * Con BD compartida, la sesión JWT puede ser una empresa secundaria pero los datos están en la principal (req.companyId).
 */
function publicTechnicians(list) {
  return (list || []).map((tech) => {
    const obj = typeof tech?.toObject === 'function' ? tech.toObject() : { ...(tech || {}) };
    const pinConfigured = !!obj.pinHash;
    delete obj.pinHash;
    obj.portalUsername = String(obj.portalUsername || '');
    obj.pinConfigured = pinConfigured;
    return obj;
  });
}

function techniciansOwnerKey(req) {
  if (req.hasSharedDatabase && req.companyId) {
    return String(req.companyId);
  }
  return req.company?.id ? String(req.company.id) : '';
}

async function getTechniciansOwnerDoc(req) {
  const key = techniciansOwnerKey(req);
  if (!key) return null;
  if (String(req.companyDoc._id) === key) return req.companyDoc;
  return Company.findById(key);
}

// Middleware para cargar empresa
router.use(authCompany);
router.use(async (req, res, next) => {
  const company = await Company.findById(req.company.id);
  if (!company) return res.status(404).json({ error: 'Empresa no encontrada' });
  req.companyDoc = company;
  next();
});

// ========== Technicians CRUD ==========
router.get('/technicians', async (req, res) => {
  const key = techniciansOwnerKey(req);
  let list;
  if (key && String(req.companyDoc._id) === key) {
    list = req.companyDoc.technicians || [];
  } else if (key) {
    const o = await Company.findById(key).select({ technicians: 1 }).lean();
    list = o?.technicians || [];
  } else {
    list = [];
  }
  const rawTechnicians = JSON.parse(JSON.stringify(list));
  
  // Función auxiliar para extraer nombre como string
  const extractName = (obj) => {
    if (!obj) return 'Sin nombre';
    
    // Si es string, devolverlo directamente
    if (typeof obj === 'string') {
      return obj.trim() || 'Sin nombre';
    }
    
    // Si es objeto con propiedad name
    if (obj && typeof obj === 'object') {
      // Si tiene propiedad name
      if (obj.name !== undefined && obj.name !== null) {
        // Si name es string
        if (typeof obj.name === 'string') {
          return obj.name.trim() || 'Sin nombre';
        }
        // Si name es objeto (caracteres indexados), convertirlo
        if (typeof obj.name === 'object') {
          try {
            const nameKeys = Object.keys(obj.name);
            if (nameKeys.length > 0) {
              // Si tiene claves numéricas, es un string indexado
              if (nameKeys.every(k => /^\d+$/.test(k))) {
                return Object.values(obj.name).join('').trim() || 'Sin nombre';
              }
            }
            return String(obj.name).trim() || 'Sin nombre';
          } catch (e) {
            return 'Sin nombre';
          }
        }
        return String(obj.name).trim() || 'Sin nombre';
      }
      
      // Si no tiene name pero tiene claves numéricas, es un string antiguo
      const keys = Object.keys(obj);
      if (keys.length > 0 && keys.every(k => /^\d+$/.test(k))) {
        try {
          return Object.values(obj).join('').trim() || 'Sin nombre';
        } catch (e) {
          return 'Sin nombre';
        }
      }
    }
    
    return 'Sin nombre';
  };
  
  // Normalizar: convertir strings antiguos a objetos con nombre SIEMPRE como string
  const technicians = rawTechnicians.map(t => {
    const name = extractName(t);
    
    // Extraer otros campos
    let identification = '';
    let basicSalary = null;
    let workHoursPerMonth = null;
    let basicSalaryPerDay = null;
    let contractType = '';
    let receivesLaborCommission = true;
    let isAppointmentTechnician = false;
    let appointmentColor = DEFAULT_APPOINTMENT_COLOR;
    
    if (t && typeof t === 'object') {
      identification = String(t.identification || '').trim();
      basicSalary = (t.basicSalary !== undefined && t.basicSalary !== null) ? Number(t.basicSalary) : null;
      workHoursPerMonth = (t.workHoursPerMonth !== undefined && t.workHoursPerMonth !== null) ? Number(t.workHoursPerMonth) : null;
      basicSalaryPerDay = (t.basicSalaryPerDay !== undefined && t.basicSalaryPerDay !== null) ? Number(t.basicSalaryPerDay) : null;
      contractType = String(t.contractType || '').trim();
      receivesLaborCommission = t.receivesLaborCommission !== false;
      isAppointmentTechnician = t.isAppointmentTechnician === true;
      appointmentColor = isValidHexColor(t.appointmentColor) ? String(t.appointmentColor).toUpperCase() : DEFAULT_APPOINTMENT_COLOR;
    }
    const portalUsername = t && typeof t === 'object' ? String(t.portalUsername || '') : '';
    const pinConfigured = !!(t && typeof t === 'object' && t.pinHash);
    
    // Retornar objeto normalizado con nombre SIEMPRE como string
    return {
      name: String(name), // Asegurar que sea string
      identification: identification,
      basicSalary: basicSalary,
      workHoursPerMonth: workHoursPerMonth,
      basicSalaryPerDay: basicSalaryPerDay,
      contractType: contractType,
      receivesLaborCommission,
      isAppointmentTechnician,
      appointmentColor,
      portalUsername,
      pinConfigured
    };
  });
  
  res.json({ technicians });
});

router.post('/technicians', async (req, res) => {
  const ownerDoc = await getTechniciansOwnerDoc(req);
  if (!ownerDoc) return res.status(404).json({ error: 'Empresa no encontrada' });

  const name = String(req.body?.name || '').trim().toUpperCase();
  const identification = String(req.body?.identification || '').trim();
  const basicSalary = (req.body?.basicSalary !== null && req.body?.basicSalary !== undefined && req.body?.basicSalary !== '') ? Number(req.body.basicSalary) : null;
  const workHoursPerMonth = (req.body?.workHoursPerMonth !== null && req.body?.workHoursPerMonth !== undefined && req.body?.workHoursPerMonth !== '') ? Number(req.body.workHoursPerMonth) : null;
  const basicSalaryPerDay = (req.body?.basicSalaryPerDay !== null && req.body?.basicSalaryPerDay !== undefined && req.body?.basicSalaryPerDay !== '') ? Number(req.body.basicSalaryPerDay) : null;
  const contractType = String(req.body?.contractType || '').trim();
  const receivesLaborCommission = req.body?.receivesLaborCommission !== false;
  const isAppointmentTechnician = req.body?.isAppointmentTechnician === true;
  const appointmentColor = isValidHexColor(req.body?.appointmentColor)
    ? String(req.body.appointmentColor).trim().toUpperCase()
    : DEFAULT_APPOINTMENT_COLOR;
  
  if (!name) return res.status(400).json({ error: 'nombre requerido' });
  
  const technicians = JSON.parse(JSON.stringify(ownerDoc.technicians || []));
  
  // Verificar si ya existe
  const existingIndex = technicians.findIndex(t => {
    const tName = typeof t === 'string' ? t.toUpperCase() : String(t?.name || '').toUpperCase();
    return tName === name;
  });
  
  if (existingIndex >= 0) {
    return res.status(409).json({ error: 'Ya existe un técnico con ese nombre' });
  }
  
  // Agregar nuevo técnico
  technicians.push({ 
    name, 
    identification, 
    basicSalary, 
    workHoursPerMonth, 
    basicSalaryPerDay, 
    contractType,
    receivesLaborCommission,
    isAppointmentTechnician,
    appointmentColor
  });
  technicians.sort((a, b) => {
    const aName = typeof a === 'string' ? a : String(a?.name || '');
    const bName = typeof b === 'string' ? b : String(b?.name || '');
    return aName.localeCompare(bName);
  });
  
  ownerDoc.technicians = technicians;
  await ownerDoc.save();
  res.status(201).json({ technicians: publicTechnicians(ownerDoc.technicians) });
});

router.put('/technicians/:name', async (req, res) => {
  try {
    const ownerDoc = await getTechniciansOwnerDoc(req);
    if (!ownerDoc) return res.status(404).json({ error: 'Empresa no encontrada' });

    const name = String(req.params.name || '').trim().toUpperCase();
    const newName = String(req.body?.name || '').trim().toUpperCase();
    const identification = String(req.body?.identification || '').trim();
    const basicSalary = (req.body?.basicSalary !== null && req.body?.basicSalary !== undefined && req.body?.basicSalary !== '') ? Number(req.body.basicSalary) : null;
    const workHoursPerMonth = (req.body?.workHoursPerMonth !== null && req.body?.workHoursPerMonth !== undefined && req.body?.workHoursPerMonth !== '') ? Number(req.body.workHoursPerMonth) : null;
    const basicSalaryPerDay = (req.body?.basicSalaryPerDay !== null && req.body?.basicSalaryPerDay !== undefined && req.body?.basicSalaryPerDay !== '') ? Number(req.body.basicSalaryPerDay) : null;
    const contractType = String(req.body?.contractType || '').trim();
    
    if (!name) return res.status(400).json({ error: 'nombre requerido' });
    if (!newName) return res.status(400).json({ error: 'nuevo nombre requerido' });
    
    const technicians = JSON.parse(JSON.stringify(ownerDoc.technicians || []));
    
    // Buscar técnico
    const existingIndex = technicians.findIndex(t => {
      const tName = typeof t === 'string' ? t.toUpperCase() : String(t?.name || '').toUpperCase();
      return tName === name;
    });
    
    if (existingIndex < 0) {
      return res.status(404).json({ error: 'Técnico no encontrado' });
    }
    const existingTech = technicians[existingIndex] || {};
    const receivesLaborCommission = req.body?.receivesLaborCommission !== undefined
      ? req.body.receivesLaborCommission !== false
      : (typeof existingTech === 'object' ? existingTech.receivesLaborCommission !== false : true);
    const isAppointmentTechnician = req.body?.isAppointmentTechnician !== undefined
      ? req.body.isAppointmentTechnician === true
      : (typeof existingTech === 'object' ? existingTech.isAppointmentTechnician === true : false);
    const existingAppointmentColor = (typeof existingTech === 'object' && isValidHexColor(existingTech.appointmentColor))
      ? String(existingTech.appointmentColor).trim().toUpperCase()
      : DEFAULT_APPOINTMENT_COLOR;
    const requestedAppointmentColor = req.body?.appointmentColor;
    if (requestedAppointmentColor !== undefined) {
      const normalizedRequested = isValidHexColor(requestedAppointmentColor)
        ? String(requestedAppointmentColor).trim().toUpperCase()
        : null;
      if (!normalizedRequested) {
        return res.status(400).json({ error: 'appointmentColor inválido' });
      }
      if (normalizedRequested !== existingAppointmentColor) {
        return res.status(400).json({ error: 'El color de agenda no se puede editar después de crear el técnico' });
      }
    }
    
    // Si el nombre cambió, verificar que no exista otro
    if (newName !== name) {
      const nameExists = technicians.some(t => {
        const tName = typeof t === 'string' ? t.toUpperCase() : String(t?.name || '').toUpperCase();
        return tName === newName;
      });
      if (nameExists) {
        return res.status(409).json({ error: 'Ya existe un técnico con ese nombre' });
      }
    }
    
    // Actualizar
    technicians[existingIndex] = { 
      name: newName, 
      identification,
      basicSalary,
      workHoursPerMonth,
      basicSalaryPerDay,
      contractType,
      receivesLaborCommission,
      isAppointmentTechnician,
      appointmentColor: existingAppointmentColor,
      portalUsername: typeof existingTech === 'object' ? String(existingTech.portalUsername || '') : '',
      pinHash: typeof existingTech === 'object' ? String(existingTech.pinHash || '') : ''
    };
    
    // Si el nombre cambió, actualizar referencias
    if (newName !== name) {
      const TechnicianAssignment = (await import('../models/TechnicianAssignment.js')).default;
      await TechnicianAssignment.updateMany(
        { companyId: ownerDoc._id, technicianName: name },
        { $set: { technicianName: newName } }
      );
    }
    
    technicians.sort((a, b) => {
      const aName = typeof a === 'string' ? a : String(a?.name || '');
      const bName = typeof b === 'string' ? b : String(b?.name || '');
      return aName.localeCompare(bName);
    });
    
    ownerDoc.technicians = technicians;
    await ownerDoc.save();
    
    res.json({ technicians: publicTechnicians(ownerDoc.technicians) });
  } catch (err) {
    res.status(500).json({ error: 'Error al actualizar técnico', message: err.message });
  }
});

router.patch('/technicians/:name/portal', async (req, res) => {
  try {
    const ownerDoc = await getTechniciansOwnerDoc(req);
    if (!ownerDoc) return res.status(404).json({ error: 'Empresa no encontrada' });

    const name = String(req.params.name || '').trim().toUpperCase();
    const username = String(req.body?.username || '').trim().toLowerCase();
    const pin = String(req.body?.pin || '').trim();
    const technicians = JSON.parse(JSON.stringify(ownerDoc.technicians || []));
    const index = technicians.findIndex((tech) => {
      const techName = typeof tech === 'string' ? tech.toUpperCase() : String(tech?.name || '').toUpperCase();
      return techName === name;
    });
    if (index < 0) return res.status(404).json({ error: 'Técnico no encontrado' });

    const current = typeof technicians[index] === 'object' ? technicians[index] : { name };
    if (!username) {
      current.portalUsername = '';
      current.pinHash = '';
    } else {
      if (!/^[a-z0-9._]{3,24}$/.test(username)) {
        return res.status(400).json({ error: 'El usuario debe tener 3 a 24 caracteres: letras, números, punto o guion bajo' });
      }
      const taken = technicians.some((tech, techIndex) => {
        if (techIndex === index || typeof tech !== 'object') return false;
        return String(tech.portalUsername || '') === username;
      });
      if (taken) return res.status(409).json({ error: 'Ese usuario ya lo tiene otro técnico' });
      if (pin && !/^\d{4,6}$/.test(pin)) {
        return res.status(400).json({ error: 'El PIN debe ser de 4 a 6 números' });
      }
      if (!pin && !current.pinHash) {
        return res.status(400).json({ error: 'Define un PIN de 4 a 6 números' });
      }
      current.portalUsername = username;
      if (pin) {
        const bcrypt = await import('bcryptjs');
        current.pinHash = await bcrypt.default.hash(pin, 10);
      }
    }

    technicians[index] = current;
    ownerDoc.technicians = technicians;
    await ownerDoc.save();
    const saved = ownerDoc.technicians.find((tech) => String(tech?.name || '').toUpperCase() === name);
    res.json({
      technician: {
        name,
        portalUsername: String(saved?.portalUsername || ''),
        pinConfigured: !!saved?.pinHash
      }
    });
  } catch (err) {
    res.status(500).json({ error: 'Error al guardar el acceso del técnico', message: err.message });
  }
});

router.delete('/technicians/:name', async (req, res) => {
  try {
    const ownerDoc = await getTechniciansOwnerDoc(req);
    if (!ownerDoc) return res.status(404).json({ error: 'Empresa no encontrada' });

    const name = decodeURIComponent(String(req.params.name || '').trim());
    if (!name) return res.status(400).json({ error: 'nombre requerido' });
    
    // Función auxiliar para extraer nombre de técnico (maneja casos corruptos)
    const extractTechName = (t) => {
      if (typeof t === 'string') {
        return t.trim();
      }
      if (t && typeof t === 'object') {
        if (t.name !== undefined && t.name !== null) {
          if (typeof t.name === 'string') {
            return t.name.trim();
          }
          if (typeof t.name === 'object') {
            // String indexado (corrupto)
            try {
              const nameKeys = Object.keys(t.name);
              if (nameKeys.length > 0 && nameKeys.every(k => /^\d+$/.test(k))) {
                return Object.values(t.name).join('').trim();
              }
            } catch (e) {
              return '';
            }
          }
          return String(t.name).trim();
        }
        // Si no tiene name pero tiene claves numéricas, es un string antiguo corrupto
        const keys = Object.keys(t);
        if (keys.length > 0 && keys.every(k => /^\d+$/.test(k))) {
          try {
            return Object.values(t).join('').trim();
          } catch (e) {
            return '';
          }
        }
      }
      return '';
    };
    
    // Normalizar technicians: convertir strings a objetos si es necesario
    const technicians = (ownerDoc.technicians || []).map((t, index) => {
      const extractedName = extractTechName(t);
      const normalizedName = extractedName.toUpperCase().trim();
      
      if (typeof t === 'string') {
        return { 
          _index: index,
          name: extractedName,
          normalizedName: normalizedName,
          original: t,
          identification: '',
          receivesLaborCommission: true,
          isAppointmentTechnician: false,
          appointmentColor: DEFAULT_APPOINTMENT_COLOR
        };
      }
      return { 
        _index: index,
        name: extractedName,
        normalizedName: normalizedName,
        original: t,
        identification: String(t.identification || '').trim(),
        basicSalary: (t.basicSalary !== undefined && t.basicSalary !== null) ? Number(t.basicSalary) : null,
        workHoursPerMonth: (t.workHoursPerMonth !== undefined && t.workHoursPerMonth !== null) ? Number(t.workHoursPerMonth) : null,
        basicSalaryPerDay: (t.basicSalaryPerDay !== undefined && t.basicSalaryPerDay !== null) ? Number(t.basicSalaryPerDay) : null,
        contractType: String(t.contractType || '').trim(),
        receivesLaborCommission: t.receivesLaborCommission !== false,
        isAppointmentTechnician: t.isAppointmentTechnician === true,
        appointmentColor: isValidHexColor(t.appointmentColor) ? String(t.appointmentColor).toUpperCase() : DEFAULT_APPOINTMENT_COLOR
      };
    });
    
    // Buscar técnico por nombre (comparación flexible)
    const normalizedSearchName = name.toUpperCase().trim();
    const techToDelete = technicians.find(t => 
      t.normalizedName === normalizedSearchName || 
      t.name === name ||
      t.name.trim() === name.trim()
    );
    
    if (!techToDelete) {
      return res.status(404).json({ error: 'Técnico no encontrado' });
    }
    
    // Eliminar técnico de la lista usando el índice original
    const updatedTechnicians = ownerDoc.technicians.filter((t, index) => index !== techToDelete._index);
    
    // Normalizar técnicos válidos restantes
    ownerDoc.technicians = updatedTechnicians.map(t => {
      const extractedName = extractTechName(t);
      if (typeof t === 'string') {
        return { name: extractedName, identification: '', receivesLaborCommission: true, isAppointmentTechnician: false, appointmentColor: DEFAULT_APPOINTMENT_COLOR };
      }
      return {
        name: extractedName,
        identification: String(t.identification || '').trim(),
        basicSalary: (t.basicSalary !== undefined && t.basicSalary !== null) ? Number(t.basicSalary) : null,
        workHoursPerMonth: (t.workHoursPerMonth !== undefined && t.workHoursPerMonth !== null) ? Number(t.workHoursPerMonth) : null,
        basicSalaryPerDay: (t.basicSalaryPerDay !== undefined && t.basicSalaryPerDay !== null) ? Number(t.basicSalaryPerDay) : null,
        contractType: String(t.contractType || '').trim(),
        receivesLaborCommission: t.receivesLaborCommission !== false,
        isAppointmentTechnician: t.isAppointmentTechnician === true,
        appointmentColor: isValidHexColor(t.appointmentColor) ? String(t.appointmentColor).toUpperCase() : DEFAULT_APPOINTMENT_COLOR
      };
    });
    
    await ownerDoc.save();
    
    // Eliminar todas las asignaciones de este técnico (por nombre normalizado y original)
    const { default: TechnicianAssignment } = await import('../models/TechnicianAssignment.js');
    await TechnicianAssignment.deleteMany({ 
      companyId: ownerDoc._id, 
      $or: [
        { technicianName: normalizedSearchName },
        { technicianName: techToDelete.name },
        { technicianName: name }
      ]
    });
    
    res.json({ technicians: publicTechnicians(ownerDoc.technicians) });
  } catch (err) {
    res.status(500).json({ error: 'Error al eliminar técnico', message: err.message });
  }
});

// Endpoint para limpiar técnicos corruptos
router.delete('/technicians-cleanup/corrupt', async (req, res) => {
  try {
    const ownerDoc = await getTechniciansOwnerDoc(req);
    if (!ownerDoc) return res.status(404).json({ error: 'Empresa no encontrada' });

    // Función auxiliar para extraer nombre de técnico (maneja casos corruptos)
    const extractTechName = (t) => {
      if (typeof t === 'string') {
        return t.trim();
      }
      if (t && typeof t === 'object') {
        if (t.name !== undefined && t.name !== null) {
          if (typeof t.name === 'string') {
            return t.name.trim();
          }
          if (typeof t.name === 'object') {
            try {
              const nameKeys = Object.keys(t.name);
              if (nameKeys.length > 0 && nameKeys.every(k => /^\d+$/.test(k))) {
                return Object.values(t.name).join('').trim();
              }
            } catch (e) {
              return '';
            }
          }
          return String(t.name).trim();
        }
        const keys = Object.keys(t);
        if (keys.length > 0 && keys.every(k => /^\d+$/.test(k))) {
          try {
            return Object.values(t).join('').trim();
          } catch (e) {
            return '';
          }
        }
      }
      return '';
    };
    
    const technicians = ownerDoc.technicians || [];
    const validTechnicians = [];
    const corruptNames = [];
    
    for (const tech of technicians) {
      const extractedName = extractTechName(tech);
      const normalizedName = extractedName.toUpperCase().trim();
      
      // Considerar corrupto si: vacío, "SIN NOMBRE", o solo espacios
      const isCorrupt = !extractedName || 
                       normalizedName === 'SIN NOMBRE' || 
                       normalizedName === '' ||
                       extractedName.length === 0;
      
      if (isCorrupt) {
        corruptNames.push(extractedName || '(vacío)');
      } else {
        // Normalizar técnico válido
        if (typeof tech === 'string') {
          validTechnicians.push({ name: extractedName, identification: '', receivesLaborCommission: true, isAppointmentTechnician: false, appointmentColor: DEFAULT_APPOINTMENT_COLOR });
        } else {
          validTechnicians.push({
            name: extractedName,
            identification: String(tech.identification || '').trim(),
            basicSalary: (tech.basicSalary !== undefined && tech.basicSalary !== null) ? Number(tech.basicSalary) : null,
            workHoursPerMonth: (tech.workHoursPerMonth !== undefined && tech.workHoursPerMonth !== null) ? Number(tech.workHoursPerMonth) : null,
            basicSalaryPerDay: (tech.basicSalaryPerDay !== undefined && tech.basicSalaryPerDay !== null) ? Number(tech.basicSalaryPerDay) : null,
            contractType: String(tech.contractType || '').trim(),
            receivesLaborCommission: tech.receivesLaborCommission !== false,
            isAppointmentTechnician: tech.isAppointmentTechnician === true,
            appointmentColor: isValidHexColor(tech.appointmentColor) ? String(tech.appointmentColor).toUpperCase() : DEFAULT_APPOINTMENT_COLOR,
            portalUsername: String(tech.portalUsername || ''),
            pinHash: String(tech.pinHash || '')
          });
        }
      }
    }
    
    if (corruptNames.length === 0) {
      return res.json({ 
        message: 'No se encontraron técnicos corruptos',
        cleaned: 0,
        technicians: publicTechnicians(ownerDoc.technicians)
      });
    }
    
    // Actualizar con solo técnicos válidos
    ownerDoc.technicians = validTechnicians;
    await ownerDoc.save();
    
    // Eliminar asignaciones de técnicos corruptos
    const { default: TechnicianAssignment } = await import('../models/TechnicianAssignment.js');
    await TechnicianAssignment.deleteMany({ 
      companyId: ownerDoc._id, 
      $or: [
        { technicianName: { $in: ['', 'SIN NOMBRE', 'Sin nombre'] } },
        { technicianName: { $exists: false } },
        { technicianName: null }
      ]
    });
    
    res.json({ 
      message: `Se eliminaron ${corruptNames.length} técnicos corruptos`,
      cleaned: corruptNames.length,
      corruptNames: corruptNames,
      technicians: publicTechnicians(ownerDoc.technicians)
    });
  } catch (err) {
    res.status(500).json({ error: 'Error al limpiar técnicos corruptos', message: err.message });
  }
});

// ========== Preferences ==========
router.get('/preferences', (req, res) => {
  res.json({ preferences: req.companyDoc.preferences || { laborPercents: [] } });
});

router.put('/preferences', async (req, res) => {
  try {
    const body = req.body || {};
    let { laborPercents, whatsAppNumber, postServiceMessage, calendar } = body;
    
    // Inicializar preferences si no existe
    req.companyDoc.preferences ||= {};
    
    // Manejar laborPercents
    if (laborPercents !== undefined) {
      if (!Array.isArray(laborPercents)) return res.status(400).json({ error: 'laborPercents debe ser array' });
      laborPercents = laborPercents
        .map(n => Number(n))
        .filter(n => Number.isFinite(n) && n >= 0 && n <= 100)
        .map(n => Math.round(n));
      // quitar duplicados y ordenar
      laborPercents = Array.from(new Set(laborPercents)).sort((a,b)=>a-b);
      req.companyDoc.preferences.laborPercents = laborPercents;
    }
    
    // Manejar whatsAppNumber
    if (typeof whatsAppNumber === 'string') {
      // store as-is; client should send E.164 or local
      req.companyDoc.preferences.whatsAppNumber = whatsAppNumber.trim();
    }
    
    // Manejar postServiceMessage
    if (postServiceMessage !== undefined && typeof postServiceMessage === 'object' && !Array.isArray(postServiceMessage)) {
      req.companyDoc.preferences.postServiceMessage ||= {};
      if (typeof postServiceMessage.ratingLink === 'string') {
        req.companyDoc.preferences.postServiceMessage.ratingLink = postServiceMessage.ratingLink.trim();
      }
      if (typeof postServiceMessage.ratingQrImageUrl === 'string') {
        req.companyDoc.preferences.postServiceMessage.ratingQrImageUrl = postServiceMessage.ratingQrImageUrl.trim();
      }
    }
    
    // Manejar calendar
    if (calendar !== undefined && typeof calendar === 'object' && !Array.isArray(calendar)) {
      req.companyDoc.preferences.calendar ||= {};
      if (typeof calendar.address === 'string') {
        req.companyDoc.preferences.calendar.address = calendar.address.trim();
      }
      if (typeof calendar.mapsLink === 'string') {
        req.companyDoc.preferences.calendar.mapsLink = calendar.mapsLink.trim();
      }
    }
    
    // Guardar solo el campo preferences usando updateOne para evitar validar otros campos
    await Company.updateOne(
      { _id: req.companyDoc._id },
      { $set: { preferences: req.companyDoc.preferences } }
    );
    
    // Recargar el documento desde la base de datos para devolver los datos actualizados
    const updatedCompany = await Company.findById(req.companyDoc._id);
    
    res.json({ preferences: updatedCompany.preferences || {} });
  } catch (err) {
    console.error('Error updating preferences:', err);
    res.status(500).json({ error: 'Error al actualizar preferencias', message: err.message });
  }
});

// ========== Features (flags por empresa) ==========
// GET actual
router.get('/features', (req, res) => {
  const features = req.companyDoc.features || {};
  const featureOptions = req.companyDoc.featureOptions || {};
  const restrictions = req.companyDoc.restrictions || {};
  res.json({ features, featureOptions, restrictions });
});

// PATCH merge parcial de flags
router.patch('/features', async (req, res) => {
  const patch = req.body || {};
  if (typeof patch !== 'object' || Array.isArray(patch)) {
    return res.status(400).json({ error: 'payload invÃ¡lido' });
  }
  req.companyDoc.features ||= {};
  Object.keys(patch).forEach(k => {
    const v = !!patch[k];
    req.companyDoc.features[k] = v;
  });
  await req.companyDoc.save();
  res.json({ features: req.companyDoc.features });
});

// GET /company/feature-options
router.get('/feature-options', (req, res) => {
  res.json({ featureOptions: req.companyDoc.featureOptions || {} });
});

// PATCH /company/feature-options
router.patch('/feature-options', async (req, res) => {
  const patch = req.body || {};
  req.companyDoc.featureOptions ||= {};
  Object.entries(patch).forEach(([moduleName, moduleOpts]) => {
    if(typeof moduleOpts !== 'object' || Array.isArray(moduleOpts)) return;
    req.companyDoc.featureOptions[moduleName] ||= {};
    Object.entries(moduleOpts).forEach(([k,v]) => { req.companyDoc.featureOptions[moduleName][k] = !!v; });
  });
  await req.companyDoc.save();
  res.json({ featureOptions: req.companyDoc.featureOptions });
});

// GET /company/restrictions
router.get('/restrictions', (req, res) => {
  res.json({ restrictions: req.companyDoc.restrictions || {} });
});

// PATCH /company/restrictions (empresa puede ver pero no debería poder cambiar; mantener para futuros casos)
router.patch('/restrictions', async (req, res) => {
  const patch = req.body || {};
  req.companyDoc.restrictions ||= {};
  
  // Manejar arrays directamente (como hiddenTabs)
  Object.entries(patch).forEach(([key, value]) => {
    if (Array.isArray(value)) {
      // Si es un array, guardarlo directamente
      req.companyDoc.restrictions[key] = value;
    } else if (typeof value === 'object' && value !== null) {
      // Si es un objeto, hacer merge profundo
      req.companyDoc.restrictions[key] ||= {};
      Object.entries(value).forEach(([k, v]) => {
        if (Array.isArray(v)) {
          req.companyDoc.restrictions[key][k] = v;
        } else {
          req.companyDoc.restrictions[key][k] = !!v;
        }
      });
    } else {
      // Valores primitivos
      req.companyDoc.restrictions[key] = value;
    }
  });
  
  await req.companyDoc.save();
  res.json({ restrictions: req.companyDoc.restrictions });
});

// ========== Qué ve el cliente (portal público) ==========
router.get('/customer-portal', (req, res) => {
  res.json({ customerPortal: sanitizeCustomerPortalConfig(req.companyDoc) });
});

router.patch('/customer-portal', async (req, res) => {
  const patch = req.body || {};
  if (typeof patch !== 'object' || Array.isArray(patch)) {
    return res.status(400).json({ error: 'payload inválido' });
  }
  const next = sanitizeCustomerPortalConfig(req.companyDoc);
  CUSTOMER_PORTAL_KEYS.forEach((key) => {
    if (patch[key] !== undefined) next[key] = patch[key] === true;
  });
  await Company.updateOne({ _id: req.companyDoc._id }, { $set: { customerPortal: next } });
  res.json({ customerPortal: next });
});

// ========== Toggle CatÃ¡logo PÃºblico ==========
// Permite activar/desactivar el catÃ¡logo pÃºblico segmentado para la empresa autenticada.
// PATCH /api/v1/company/public-catalog { "enabled": true|false }
router.patch('/public-catalog', async (req, res) => {
  const { enabled } = req.body || {};
  if (typeof enabled !== 'boolean') return res.status(400).json({ error: 'enabled (boolean) requerido' });
  if (!req.companyDoc.active) return res.status(400).json({ error: 'Empresa inactiva, no se puede cambiar el catÃ¡logo' });
  req.companyDoc.publicCatalogEnabled = enabled;
  await req.companyDoc.save();
  res.json({ publicCatalogEnabled: req.companyDoc.publicCatalogEnabled });
});

export default router;

// ===== Technician config (labor kinds + technician rates) =====
// GET /api/v1/company/tech-config
router.get('/tech-config', async (req, res) => {
  let cfg = await TechnicianConfig.findOne({ companyId: req.companyDoc._id });
  if (!cfg) {
    // bootstrap from Company preferences if present
    const legacyKinds = req.companyDoc?.preferences?.laborKinds || ['MOTOR','SUSPENSION','FRENOS'];
    const kinds = Array.isArray(legacyKinds) && legacyKinds.length > 0 && typeof legacyKinds[0] === 'string'
      ? legacyKinds.map(k => ({ name: String(k).toUpperCase(), defaultPercent: 0 }))
      : legacyKinds;
    cfg = await TechnicianConfig.create({ companyId: req.companyDoc._id, laborKinds: kinds, technicians: [] });
  } else {
    // Migrar laborKinds antiguos (strings) a objetos
    if (cfg.laborKinds && cfg.laborKinds.length > 0 && typeof cfg.laborKinds[0] === 'string') {
      cfg.laborKinds = cfg.laborKinds.map(k => ({ name: String(k).toUpperCase(), defaultPercent: 0 }));
      await cfg.save();
    }
  }
  res.json({ config: cfg.toObject() });
});

// PUT /api/v1/company/tech-config
router.put('/tech-config', async (req, res) => {
  const body = req.body || {};
  const kinds = Array.isArray(body.laborKinds) ? body.laborKinds : undefined;
  const techs = Array.isArray(body.technicians) ? body.technicians : undefined;
  let cfg = await TechnicianConfig.findOne({ companyId: req.companyDoc._id });
  if (!cfg) cfg = new TechnicianConfig({ companyId: req.companyDoc._id });
  if (kinds) {
    const cleaned = [];
    for (const k of kinds) {
      if (typeof k === 'string') {
        // Migración: convertir string a objeto
        cleaned.push({ name: String(k).trim().toUpperCase(), defaultPercent: 0 });
      } else if (k && k.name) {
        const name = String(k.name || '').trim().toUpperCase();
        if (!name) continue;
        const defaultPercent = Number(k.defaultPercent || 0);
        if (!Number.isFinite(defaultPercent) || defaultPercent < 0 || defaultPercent > 100) continue;
        cleaned.push({ name, defaultPercent });
      }
    }
    // Eliminar duplicados por nombre
    const unique = [];
    const seen = new Set();
    for (const k of cleaned) {
      if (!seen.has(k.name)) {
        seen.add(k.name);
        unique.push(k);
      }
    }
    cfg.laborKinds = unique;
  }
  if (techs) {
    const cleaned = [];
    for (const t of techs) {
      const name = String(t?.name||'').trim().toUpperCase(); if (!name) continue;
      const active = !!t?.active;
      const colorRaw = String(t?.color||'').trim();
      const color = /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/.test(colorRaw) ? colorRaw.toUpperCase() : '#2563EB';
      const rates = Array.isArray(t?.rates) ? t.rates.map(r=>({ kind: String(r?.kind||'').trim().toUpperCase(), percent: Number(r?.percent||0) })) : [];
      const valRates = rates.filter(r=> r.kind && Number.isFinite(r.percent) && r.percent>=0 && r.percent<=100);
      cleaned.push({ name, active, color, rates: valRates });
    }
    cfg.technicians = cleaned;
  }
  await cfg.save();
  res.json({ config: cfg.toObject() });
});


