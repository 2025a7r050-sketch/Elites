import { Router } from 'express';
import { requireAuth } from '../../middleware/auth';
import { presignRateLimiter } from '../../middleware/rateLimiter';
import { validate } from '../../middleware/validate';
import { mediaController } from './media.controller';
import { presignMediaSchema } from './media.schema';

const router = Router();

router.use(requireAuth);

router.post(
  '/presign',
  presignRateLimiter,
  validate({ body: presignMediaSchema }),
  mediaController.presign,
);

export { router as mediaRouter };
