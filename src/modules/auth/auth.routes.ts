import { Router } from 'express';
import { authRateLimiter } from '../../middleware/rateLimiter';
import { validate } from '../../middleware/validate';
import { authController } from './auth.controller';
import {
  completeProfileSchema,
  requestOtpSchema,
  verifyOtpSchema,
} from './auth.schema';

const router = Router();

router.use(authRateLimiter);

router.post('/otp/request', validate({ body: requestOtpSchema }), authController.requestOtp);
router.post('/otp/verify', validate({ body: verifyOtpSchema }), authController.verifyOtp);
router.post(
  '/otp/complete-profile',
  validate({ body: completeProfileSchema }),
  authController.completeProfile,
);
router.post('/refresh', authController.refresh);
router.post('/logout', authController.logout);

export { router as authRouter };
