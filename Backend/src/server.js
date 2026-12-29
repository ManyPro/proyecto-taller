import 'dotenv/config';
import 'express-async-errors';

import express from 'express';
import cors from 'cors';
import morgan from 'morgan';
import helmet from 'helmet';
import compression from 'compression';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { logger } from './lib/logger.js';
import Note from './models/Note.js';
import CalendarEvent from './models/CalendarEvent.js';
import Sale from './models/Sale.js';
import AccountReceivable from './models/AccountReceivable.js';
import PriceEntry from './models/PriceEntry.js';

import { authCompany } from './middlewares/auth.js';
import skusRouter from './routes/skus.routes.js';
import companyAuthRouter from './routes/auth.routes.js';
import healthRouter from './routes/health.js';
import inventoryRouter from './routes/inventory.routes.js';
import mediaRouter from './routes/media.routes.js';
import notesRouter from './routes/notes.routes.js';
import pricesRoutes from './routes/prices.routes.js';
import quotesRouter from './routes/quotes.routes.js';
import salesRouter from './routes/sales.routes.js';
import salesStreamRouter from './routes/sales.stream.route.js';
import servicesRouter from './routes/services.routes.js';
import profilesRouter from './routes/profiles.routes.js';
import companyRouter from './routes/company.routes.js';
import cashflowRouter from './routes/cashflow.routes.js';
import templatesRouter from './routes/templates.routes.js';
import notificationsRouter from './routes/notifications.routes.js';
import gmailRouter from './routes/gmail.routes.js';
import payrollRouter from './routes/payroll.routes.js';
import customerPublicRouter from './routes/customer.public.routes.js';
import adminRouter from './routes/admin.routes.js';
import adminCompanyRouter from './routes/admin.company.routes.js';
import vehiclesRouter from './routes/vehicles.routes.js';
import receivablesRouter from './routes/receivables.routes.js';
import calendarRouter from './routes/calendar.routes.js';
import chatsRouter from './routes/chats.routes.js';
import maintenanceRouter from './routes/maintenance.routes.js';
import customerRouter from './routes/customer.routes.js';
import purchasesRouter from './routes/purchases.routes.js';
import investmentsRouter from './routes/investments.routes.js';
import diagnosisRouter from './routes/diagnosis.routes.js';
import technicianRouter from './routes/technician.routes.js';
import technicianReviewRouter from './routes/technicianReview.routes.js';
import { authTechnician } from './middlewares/auth.js';
import { checkCalendarNotifications } from './controllers/calendar.controller.js';
import { handleGmailCallback, pollGmailInboxes } from './controllers/gmail.controller.js';
import { runCashScheduleJob } from './controllers/cashSessions.controller.js';
import { runPayrollPeriodScheduleJob } from './controllers/payroll.controller.js';

const app = express();
app.disable('x-powered-by');
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      imgSrc: ["'self'", 'data:', 'https:', 'blob:'],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      styleSrc: ["'self'", 'https:', "'unsafe-inline'"],
      connectSrc: ["'self'", 'https:', 'http:'],
      objectSrc: ["'none'"],
      frameAncestors: ["'self'"],
      upgradeInsecureRequests: []
    }
  },
  referrerPolicy: { policy: 'no-referrer' }
}));
// Compression middleware - excluir PDFs y otros binarios
app.use(compression({
  filter: (req, res) => {
    // No comprimir PDFs ni otros binarios
    const contentType = res.getHeader('content-type') || '';
    if (contentType.includes('application/pdf') || 
        contentType.includes('image/') || 
        contentType.includes('application/octet-stream')) {
      return false;
    }
    // Usar el filtro por defecto para otros tipos
    return compression.filter(req, res);
  }
}));

// requestId + access log
app.use((req, res, next) => {
  const rid = crypto.randomUUID();
  req.requestId = rid;
  res.setHeader('X-Request-ID', rid);
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const end = process.hrtime.bigint();
    const ms = Number(end - start)/1e6;
    logger.info('access', {
      rid,
      method: req.method,
      path: req.originalUrl,
      status: res.statusCode,
      ms: Math.round(ms*100)/100,
      ip: req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress,
      ua: req.headers['user-agent'] || ''
    });
  });
  next();
});

// --- In-memory rate limits (simple buckets) ---
const rlBuckets = new Map(); // key -> { count, ts }
const RL_WINDOW = 60_000;
const RL_PUBLIC_MAX = parseInt(process.env.PUBLIC_RATE_MAX || '120',10);
const RL_CHECKOUT_MAX = parseInt(process.env.CHECKOUT_RATE_MAX || '30',10); // más estricto
const RL_AUTH_MAX = parseInt(process.env.AUTH_RATE_MAX || '40',10);

function applyRate(ip, key, limit){
  const now = Date.now();
  const bucketKey = ip + '|' + key;
  const bucket = rlBuckets.get(bucketKey) || { count:0, ts: now };
  if(now - bucket.ts > RL_WINDOW){ bucket.count = 0; bucket.ts = now; }
  bucket.count++;
  rlBuckets.set(bucketKey, bucket);
  return bucket.count <= limit;
}

function rateLimit(req, res, next){
  const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';
  const p = req.path;
  // Extraer companyId si existe en rutas públicas /api/v1/public/catalog/:companyId/...
  let companyIdSegment = 'na';
  const match = p.match(/^\/api\/v1\/public\/catalog\/([^\/]+)\//);
  if(match) companyIdSegment = match[1];
  // Checkout endpoint includes companyId segment: /api/v1/public/catalog/:companyId/checkout
  if(/^\/api\/v1\/public\/catalog\/(?:[^\/]+)\/checkout/.test(p)){
    if(!applyRate(ip,`checkout:${companyIdSegment}`, RL_CHECKOUT_MAX)){
      logger.warn('rate.limit.checkout', { ip });
      return res.status(429).json({ error: 'Demasiados intentos de checkout. Intenta en un minuto.' });
    }
    return next();
  }
  if(/^\/api\/v1\/public\/customer\/[^/]+\/auth$/.test(p)){
    if(!applyRate(ip,'customer-auth', 12)){
      logger.warn('rate.limit.customer-auth', { ip });
      return res.status(429).json({ error: 'Demasiados intentos. Espera un minuto.' });
    }
    return next();
  }
  if(p.startsWith('/api/v1/auth/company')){
    if(!applyRate(ip,'auth', RL_AUTH_MAX)){
      logger.warn('rate.limit.auth', { ip });
      return res.status(429).json({ error: 'Demasiadas solicitudes de autenticación. Espera un momento.' });
    }
    return next();
  }
  if(p.startsWith('/api/v1/public/catalog')){
    if(!applyRate(ip,`public:${companyIdSegment}`, RL_PUBLIC_MAX)){
      logger.warn('rate.limit.public', { ip, path: p });
      return res.status(429).json({ error: 'Rate limit excedido. Intenta en un momento.' });
    }
  }
  next();
}

// --- Lightweight ETag + Cache-Control for GET public catalog ---
function publicCacheHeaders(req, res, next){
  if(req.method !== 'GET' || !req.path.startsWith('/api/v1/public/catalog')) return next();
  res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=120');
  // Build a weak ETag from path + query
  const tagBase = req.originalUrl + '|' + (process.env.CACHE_VERSION || 'v1');
  const etag = 'W/"' + Buffer.from(tagBase).toString('base64').slice(0,16) + '"';
  const inm = req.headers['if-none-match'];
  if(inm && inm === etag){
    res.status(304).end();
    return;
  }
  res.setHeader('ETag', etag);
  next();
}

// --- CORS allowlist ---
const envAllow = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);

const defaultAllow = [
  'https://proyecto-taller.netlify.app',
  'https://proyecto-taller-dev.netlify.app',
  'http://localhost',
  'http://127.0.0.1',
  'http://localhost:5173',
  'http://localhost:3000',
  'http://localhost:8080'
];

const allowList = envAllow.length ? envAllow : defaultAllow;
// Permitir todos los orígenes si ALLOWED_ORIGINS contiene '*' o si está en desarrollo
const allowAll = allowList.includes('*') || process.env.ALLOWED_ORIGINS === '*' || process.env.NODE_ENV === 'development';
logger.info('[CORS] allowList', { allowList, allowAll, nodeEnv: process.env.NODE_ENV, allowedOrigins: process.env.ALLOWED_ORIGINS });

const corsOptions = {
  origin(origin, cb) {
    if (allowAll) return cb(null, true);
    if (!origin) return cb(null, true);           // Postman/cURL o mismo origen sin Origin
    if (allowList.includes(origin)) return cb(null, true);
    return cb(new Error('Not allowed by CORS'));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'Cache-Control']
};

app.use(cors(corsOptions));
app.options('*', cors(corsOptions));

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
// app.use(morgan('tiny')); // redundante con access log estructurado
app.use(rateLimit);
app.use(publicCacheHeaders);

// Static uploads (local driver)
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
app.use('/uploads', express.static(path.join(__dirname, '..', 'uploads'), {
  // Los archivos se guardan con nombre único (timestamp+uuid), así que es seguro cachear fuerte.
  maxAge: '365d',
  immutable: true
}));

app.get('/', (_req, res) => {
  res.status(200).json({ ok: true, name: 'taller-backend', ts: new Date().toISOString() });
});

// Public routes
app.get('/api/gmail/callback', handleGmailCallback);
app.use('/api/v1/health', healthRouter);
app.use('/api/v1/media', mediaRouter);
app.use('/api/v1/sales', salesStreamRouter);
app.use('/api/v1/auth/company', companyAuthRouter);
app.use('/api/v1/technician', authTechnician, technicianRouter);
app.use('/api/v1/public/customer', customerPublicRouter);
app.use('/api/v1/admin', adminRouter);
app.use('/api/v1/admin/company', adminCompanyRouter);

async function withCompanyDefaults(req, _res, next) {
  try {
    if (req.company?.id) {
      const originalCompanyId = String(req.company.id);
      
      try {
        const Company = (await import('./models/Company.js')).default;
        const companyDoc = await Company.findById(originalCompanyId).select('sharedDatabaseId sharedDatabaseConfig').lean();
        
        // Si la empresa no existe, usar el ID original y continuar
        if (!companyDoc) {
          req.companyId = originalCompanyId;
          req.originalCompanyId = originalCompanyId;
          req.hasSharedDatabase = false;
        } else {
          // Determinar qué companyId usar según el nuevo sistema o el antiguo (compatibilidad)
          let effectiveCompanyId = originalCompanyId;
          let hasSharedDatabase = false;
          
          // Nuevo sistema: sharedDatabaseConfig.sharedFrom
          if (companyDoc?.sharedDatabaseConfig?.sharedFrom?.companyId) {
            effectiveCompanyId = String(companyDoc.sharedDatabaseConfig.sharedFrom.companyId);
            hasSharedDatabase = true;
          }
          // Sistema antiguo: sharedDatabaseId (compatibilidad)
          else if (companyDoc?.sharedDatabaseId) {
            effectiveCompanyId = String(companyDoc.sharedDatabaseId);
            hasSharedDatabase = true;
          }
          
          // Cuando hay base compartida, se comparte TODA la data (ventas, calendario, inventario, clientes, etc.)
          // No hay restricciones por tipo de ruta
          
          req.companyId = effectiveCompanyId;
          req.originalCompanyId = originalCompanyId;
          req.hasSharedDatabase = hasSharedDatabase;
        }
      } catch (err) {
        // Si hay error, usar el ID original y loguear el error
        logger.error('[withCompanyDefaults] Error obteniendo información de empresa', { 
          error: err?.message, 
          stack: err?.stack,
          companyId: originalCompanyId 
        });
        req.companyId = originalCompanyId;
        req.originalCompanyId = originalCompanyId;
        req.hasSharedDatabase = false;
      }
      
      if (req.user?.id) req.userId = String(req.user.id);

      if (req.method === 'GET') {
        req.query = { ...req.query, companyId: req.companyId };
      }
      if (['POST', 'PUT', 'PATCH'].includes(req.method)) {
        req.body ||= {};
        if (!req.body.companyId) req.body.companyId = req.companyId;
        if (!req.body.userId && req.userId) req.body.userId = req.userId;
      }
    } else {
      // Si no hay req.company.id, asegurar que req.companyId esté definido si es necesario
      // Esto puede pasar en algunos endpoints que no requieren autenticación completa
      if (!req.companyId && req.company?.id) {
        req.companyId = String(req.company.id);
        req.originalCompanyId = String(req.company.id);
      }
    }
    next();
  } catch (err) {
    // Capturar cualquier error no esperado en el middleware
    logger.error('[withCompanyDefaults] Error crítico en middleware', { 
      error: err?.message, 
      stack: err?.stack 
    });
    // Continuar con valores por defecto para no romper la aplicación
    if (req.company?.id) {
      req.companyId = String(req.company.id);
      req.originalCompanyId = String(req.company.id);
      req.hasSharedDatabase = false;
    }
    next();
  }
}

app.use('/api/v1/notes', authCompany, withCompanyDefaults, notesRouter);
app.use('/api/v1/calendar', authCompany, withCompanyDefaults, calendarRouter);
app.use('/api/v1/sales', authCompany, withCompanyDefaults, salesRouter);
app.use('/api/v1/inventory', authCompany, withCompanyDefaults, inventoryRouter);
app.use('/api/v1/purchases', authCompany, withCompanyDefaults, purchasesRouter);
app.use('/api/v1/investments', authCompany, withCompanyDefaults, investmentsRouter);
app.use('/api/v1/services', authCompany, withCompanyDefaults, servicesRouter);
app.use('/api/v1/prices', authCompany, withCompanyDefaults, pricesRoutes);
app.use('/api/v1/quotes', authCompany, withCompanyDefaults, quotesRouter);
app.use('/api/v1/chats', authCompany, withCompanyDefaults, chatsRouter);
app.use('/api/v1/profiles', authCompany, withCompanyDefaults, profilesRouter);
app.use('/api/v1/company', authCompany, withCompanyDefaults, companyRouter);
app.use('/api/v1/cashflow', authCompany, withCompanyDefaults, cashflowRouter);
app.use('/api/v1/receivables', authCompany, withCompanyDefaults, receivablesRouter);
app.use('/api/v1/templates', authCompany, withCompanyDefaults, templatesRouter);
app.use('/api/v1/notifications', authCompany, withCompanyDefaults, notificationsRouter);
app.use('/api/v1/gmail', authCompany, withCompanyDefaults, gmailRouter);
app.use('/api/v1/skus', authCompany, withCompanyDefaults, skusRouter);
app.use('/api/v1/payroll', authCompany, withCompanyDefaults, payrollRouter);
app.use('/api/v1/maintenance', authCompany, withCompanyDefaults, maintenanceRouter);
app.use('/api/v1/customers', authCompany, withCompanyDefaults, customerRouter);
app.use('/api/v1/technician-reviews', authCompany, withCompanyDefaults, technicianReviewRouter);
app.use('/api/v1/vehicles', authCompany, vehiclesRouter); // Global, sin companyId
app.use('/api/v1/diagnosis', authCompany, withCompanyDefaults, diagnosisRouter);

app.use((err, _req, res, _next) => {
  const isJsonParse = err?.type === 'entity.parse.failed' || (err instanceof SyntaxError && 'body' in err);
  const status = isJsonParse ? 400 : (err.status || 500);
  const msg = isJsonParse ? 'JSON invalido o cuerpo no soportado' : (err.message || 'Internal error');
  logger.error('request.error', { rid: _req.requestId, status, msg, stack: err.stack?.split('\n').slice(0,4).join('\n') });
  if (!res.headersSent) res.status(status).json({ error: msg, requestId: _req.requestId });
});

const { MONGODB_URI } = process.env;
if (!MONGODB_URI) {
  logger.error('config.missing.mongodb_uri');
  process.exit(1);
}

const AppMigration = mongoose.models.AppMigration || mongoose.model('AppMigration', new mongoose.Schema({
  key: { type: String, required: true, unique: true }
}, { timestamps: true }));

async function keepLastCreditReceivable() {
  const key = 'cartera-keep-last-credit-20261221';
  const done = await AppMigration.findOne({ key });
  if (done) return;
  const last = await Sale.findOne({
    status: 'closed',
    $or: [
      { paymentMethod: { $in: ['CREDITO', 'CRÉDITO', 'credito'] } },
      { 'paymentMethods.method': { $in: ['CREDITO', 'CRÉDITO', 'credito'] } }
    ]
  }).sort({ closedAt: -1, updatedAt: -1 });
  const removed = last
    ? await AccountReceivable.deleteMany({ saleId: { $ne: last._id } })
    : await AccountReceivable.deleteMany({});
  if (last && !(await AccountReceivable.findOne({ saleId: last._id }))) {
    const credit = (last.paymentMethods || []).find(method => /cr[eé]dito/i.test(method.method || '')) || {};
    await AccountReceivable.create({
      companyId: String(last.companyId),
      saleId: last._id,
      saleNumber: String(last.number || '').padStart(5, '0'),
      customer: last.customer || {},
      vehicle: last.vehicle || {},
      companyAccountId: last.companyAccountId || null,
      totalAmount: Number(credit.amount || last.total || 0),
      paidAmount: 0,
      includeInPending: true,
      source: 'sale'
    });
  }
  await AppMigration.create({ key });
  logger.info('cartera.trimmed', { keptSale: last?._id ? String(last._id) : null, removed: removed.deletedCount });
}

async function retireInvestmentPrices() {
  const deleted = await PriceEntry.deleteMany({ type: 'inversion' });
  const cleared = await PriceEntry.updateMany(
    { investmentValue: { $gt: 0 } },
    { $set: { investmentValue: 0 } }
  );
  logger.info('prices.investment.retired', {
    deleted: deleted.deletedCount,
    cleared: cleared.modifiedCount
  });
}

async function purgeRetiredNotes() {
  const notes = await Note.deleteMany({});
  const reminders = await CalendarEvent.deleteMany({
    $or: [
      { eventType: 'reminder' },
      { noteId: { $exists: true, $ne: null } }
    ]
  });
  logger.info('notes.purged', {
    notes: notes.deletedCount,
    reminders: reminders.deletedCount
  });
}

mongoose.connect(MONGODB_URI, { dbName: process.env.MONGODB_DB || 'taller' })
  .then(() => {
    logger.info('mongo.connected', { db: process.env.MONGODB_DB || 'taller' });
    purgeRetiredNotes().catch(err => {
      logger.error('notes.purge.error', { err: err.message });
    });
    retireInvestmentPrices().catch(err => {
      logger.error('prices.investment.retire.error', { err: err.message });
    });
    keepLastCreditReceivable().catch(err => {
      logger.error('cartera.trim.error', { err: err.message });
    });
    
    // Iniciar job periódico para verificar notificaciones del calendario
    // Ejecutar después de un pequeño delay para asegurar que MongoDB esté completamente conectado
    setTimeout(() => {
      try {
        // Ejecutar inmediatamente y luego cada minuto
        checkCalendarNotifications().catch(err => {
          logger.error('calendar.notifications.job.error', { err: err.message });
        });
        setInterval(() => {
          checkCalendarNotifications().catch(err => {
            logger.error('calendar.notifications.job.error', { err: err.message });
          });
          runCashScheduleJob().catch(err => {
            logger.error('cash.schedule.job.error', { err: err.message });
          });
          runPayrollPeriodScheduleJob().catch(err => {
            logger.error('payroll.period.schedule.job.error', { err: err.message });
          });
        }, 60 * 1000); // Cada 60 segundos
        logger.info('calendar.notifications.job.started');
        runCashScheduleJob().catch(err => {
          logger.error('cash.schedule.job.error', { err: err.message });
        });
        logger.info('cash.schedule.job.started');
        runPayrollPeriodScheduleJob().catch(err => {
          logger.error('payroll.period.schedule.job.error', { err: err.message });
        });
        logger.info('payroll.period.schedule.job.started');

        pollGmailInboxes().catch(err => {
          logger.error('gmail.poll.init.error', { err: err.message });
        });
        setInterval(() => {
          pollGmailInboxes().catch(err => {
            logger.error('gmail.poll.job.error', { err: err.message });
          });
        }, 20 * 1000);
        logger.info('gmail.poll.job.started');
      } catch (err) {
        logger.error('calendar.notifications.job.init.error', { err: err.message });
        // No fallar el servidor si el job no se puede iniciar
      }
    }, 2000); // Esperar 2 segundos después de la conexión
  })
  .catch(err => {
    logger.error('mongo.connect.error', { err: err.message });
    process.exit(1);
  });

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  logger.info('server.listen', { port: PORT });
});

