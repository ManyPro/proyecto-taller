import { Router } from 'express';
import { listReviews, pendingReviewCount, publishReview, returnReview, reviewDiagnosisPdf } from '../controllers/technicianPortal.controller.js';

const router = Router();

router.get('/pending', pendingReviewCount);
router.get('/', listReviews);
router.get('/:id/pdf', reviewDiagnosisPdf);
router.post('/:id/publish', publishReview);
router.post('/:id/return', returnReview);

export default router;
