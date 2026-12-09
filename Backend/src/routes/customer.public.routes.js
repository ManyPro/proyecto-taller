import { Router } from 'express';
import { authCustomer } from '../middlewares/auth.js';
import {
  listCompanies,
  authenticateCustomer,
  getVehicleServices,
  getVehicleServiceSchedule,
  updateVehicleServiceSchedule,
  listCustomerDiagnostics,
  downloadCustomerDiagnosis
} from '../controllers/customer.public.controller.js';

const router = Router();

router.get('/companies', listCompanies);
router.post('/:companyId/auth', authenticateCustomer);
router.get('/:companyId/services', authCustomer, getVehicleServices);
router.get('/:companyId/diagnostics', authCustomer, listCustomerDiagnostics);
router.get('/:companyId/diagnostics/:id/pdf', authCustomer, downloadCustomerDiagnosis);
router.get('/:companyId/schedule', authCustomer, getVehicleServiceSchedule);
router.put('/:companyId/schedule', authCustomer, updateVehicleServiceSchedule);

export default router;

