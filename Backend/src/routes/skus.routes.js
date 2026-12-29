import express from 'express';
import * as skusController from '../controllers/skus.controller.js';
import { authCompany } from '../middlewares/auth.js';

const router = express.Router();

router.use(authCompany);

// Solo la sugerencia del siguiente código. El seguimiento de stickers ya no se usa.
router.get('/suggestion/:prefix', skusController.getSKUSuggestion);

export default router;
