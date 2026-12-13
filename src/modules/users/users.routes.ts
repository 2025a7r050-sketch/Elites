import { Router } from 'express';
import { requireAuth } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { usersController } from './users.controller';
import { searchUsersQuerySchema } from './users.schema';

const router = Router();

router.use(requireAuth);

router.get('/search', validate({ query: searchUsersQuerySchema }), usersController.search);

export { router as usersRouter };
