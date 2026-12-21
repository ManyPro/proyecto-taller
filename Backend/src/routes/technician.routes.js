import { Router } from 'express';
import { authTechnician } from '../middlewares/auth.js';
import {
  technicianMe,
  listOpenSales,
  createSaleByPlate,
  getChecklist,
  getDiagnosis,
  saveDiagnosis,
  createReport,
  technicianLabor,
  technicianSettlementPdf,
  technicianDiagnosisPdf
} from '../controllers/technicianPortal.controller.js';

const router = Router();
router.use(authTechnician);

router.get('/me', technicianMe);
router.get('/sales/open', listOpenSales);
router.post('/sales', createSaleByPlate);
router.get('/checklist', getChecklist);
router.get('/diagnosis', getDiagnosis);
router.put('/diagnosis', saveDiagnosis);
router.post('/diagnosis/:id/report', createReport);
router.get('/labor', technicianLabor);
router.get('/settlements/:id/pdf', technicianSettlementPdf);
router.get('/diagnosis/:id/pdf', technicianDiagnosisPdf);

export default router;
