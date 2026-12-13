import { Router } from 'express';
import { requireAuth } from '../../middleware/auth';
import { requireGroupMember } from '../../middleware/rbac';
import { validate } from '../../middleware/validate';
import { messagesController } from './messages.controller';
import {
  groupIdParamSchema,
  listMessagesQuerySchema,
  messageParamsSchema,
  sendMessageBodySchema,
} from './messages.schema';

const router = Router({ mergeParams: true });

router.use(requireAuth, requireGroupMember);

router.get(
  '/',
  validate({ params: groupIdParamSchema, query: listMessagesQuerySchema }),
  messagesController.list,
);

router.post(
  '/',
  validate({ params: groupIdParamSchema, body: sendMessageBodySchema }),
  messagesController.create,
);

router.delete(
  '/:messageId',
  validate({ params: messageParamsSchema }),
  messagesController.remove,
);

export { router as messagesRouter };
