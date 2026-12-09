import jwt from 'jsonwebtoken';
import { logger } from '../lib/logger.js';

function parseBearer(req) {
  const h = req.headers.authorization || '';
  const [scheme, token] = h.split(' ');
  return scheme?.toLowerCase() === 'bearer' ? token : null;
}

export function authUser(req, res, next) {
  try {
    const token = parseBearer(req);
    if (!token) return res.status(401).json({ error: 'Missing Bearer token' });
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    req.user = { id: payload.sub, ...payload };
    next();
  } catch {
    return res.status(401).json({ error: 'Invalid token' });
  }
}

export function authCompany(req, res, next) {
  try {
    const token = parseBearer(req);
    if (!token) {
      logger.warn('[authCompany] Missing Bearer token', { path: req.path, method: req.method });
      return res.status(401).json({ error: 'Missing Bearer token' });
    }
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    if (payload?.kind === 'boss' || payload?.kind === 'technician' || payload?.kind === 'customer') {
      logger.warn('[authCompany] Restricted token rejected on company route', { path: req.path, method: req.method, kind: payload?.kind, companyId: payload.companyId });
      return res.status(403).json({ error: 'Este acceso no puede usar las rutas de la empresa' });
    }
    if (!payload.companyId) {
      logger.warn('[authCompany] No company in token', { path: req.path, method: req.method, userId: payload.sub });
      return res.status(403).json({ error: 'No company in token' });
    }
    req.company = { id: payload.companyId };
    req.user = { id: payload.sub, ...payload };
    logger.debug('[authCompany] Authenticated', { path: req.path, method: req.method, companyId: payload.companyId });
    next();
  } catch (err) {
    logger.warn('[authCompany] Invalid token', { path: req.path, method: req.method, error: err?.message });
    return res.status(401).json({ error: 'Invalid token' });
  }
}

export function authTechnician(req, res, next) {
  try {
    const token = parseBearer(req);
    if (!token) return res.status(401).json({ error: 'Missing Bearer token' });
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    if (payload?.kind !== 'technician' || payload?.role !== 'technician' || !payload?.companyId || !payload?.technicianName) {
      return res.status(403).json({ error: 'Invalid technician token' });
    }
    req.company = { id: payload.companyId };
    req.user = { id: payload.sub, ...payload };
    req.technician = {
      username: String(payload.username || '').toLowerCase().trim(),
      name: String(payload.technicianName || '').trim().toUpperCase()
    };
    next();
  } catch (err) {
    logger.warn('[authTechnician] Invalid token', { path: req.path, method: req.method, error: err?.message });
    return res.status(401).json({ error: 'Invalid token' });
  }
}

export function authCustomer(req, res, next) {
  try {
    const token = parseBearer(req);
    if (!token) return res.status(401).json({ error: 'Inicia sesión de nuevo' });
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    if (payload?.kind !== 'customer' || payload?.role !== 'customer' || !payload?.companyId || !payload?.plate) {
      return res.status(403).json({ error: 'Acceso de cliente inválido' });
    }
    if (String(req.params.companyId || '') !== String(payload.companyId)) {
      return res.status(403).json({ error: 'Acceso de cliente inválido' });
    }
    req.customer = {
      companyId: String(payload.companyId),
      plate: String(payload.plate).trim().toUpperCase()
    };
    next();
  } catch (err) {
    logger.warn('[authCustomer] Invalid token', { path: req.path, method: req.method, error: err?.message });
    return res.status(401).json({ error: 'La sesión expiró. Entra de nuevo.' });
  }
}

export function authAdmin(req, res, next){
  try{
    const token = parseBearer(req);
    if(!token) return res.status(401).json({ error: 'Missing Bearer token' });
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    if(payload?.kind !== 'admin' && payload?.kind !== 'dev') return res.status(403).json({ error: 'No admin token' });
    req.user = { id: payload.sub, ...payload };
    next();
  }catch{ return res.status(401).json({ error: 'Invalid token' }); }
}

export function requireAdminRole(...roles){
  return function(req, res, next){
    const r = req.user?.role;
    if(!r) return res.status(403).json({ error: 'No role' });
    if(roles.length && !roles.includes(r)) return res.status(403).json({ error: 'Forbidden' });
    next();
  };
}
