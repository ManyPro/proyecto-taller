import { Router } from 'express';
import { listReviews, publishReview, returnReview } from '../controllers/technicianPortal.controller.js';

const router = Router();

router.get('/', listReviews);
router.post('/:id/publish', publishReview);
router.post('/:id/return', returnReview);

export default router;
