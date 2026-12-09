import { Router } from 'express';
import { authTechnician } from '../middlewares/auth.js';
import {
  technicianMe,
  listOpenSales,
  getChecklist,
  getDiagnosis,
  saveDiagnosis,
  createReport,
  technicianLabor,
  technicianSettlementPdf
} from '../controllers/technicianPortal.controller.js';

const router = Router();
router.use(authTechnician);

router.get('/me', technicianMe);
router.get('/sales/open', listOpenSales);
router.get('/checklist', getChecklist);
router.get('/diagnosis', getDiagnosis);
router.put('/diagnosis', saveDiagnosis);
router.post('/diagnosis/:id/report', createReport);
router.get('/labor', technicianLabor);
router.get('/settlements/:id/pdf', technicianSettlementPdf);

export default router;
