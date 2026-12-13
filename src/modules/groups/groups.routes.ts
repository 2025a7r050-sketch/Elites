import { Router } from 'express';
import { requireAuth } from '../../middleware/auth';
import { requireGroupMember, requireGroupRole } from '../../middleware/rbac';
import { validate } from '../../middleware/validate';
import { messagesRouter } from '../messages/messages.routes';
import { groupsController } from './groups.controller';
import {
  addMembersSchema,
  createGroupSchema,
  groupMemberParamsSchema,
  groupParamsSchema,
  updateMemberRoleSchema,
} from './groups.schema';

const router = Router();

router.use(requireAuth);

router.post('/', validate({ body: createGroupSchema }), groupsController.create);
router.get('/', groupsController.list);

router.get(
  '/:groupId',
  validate({ params: groupParamsSchema }),
  requireGroupMember,
  groupsController.getById,
);

router.post(
  '/:groupId/members',
  validate({ params: groupParamsSchema, body: addMembersSchema }),
  requireGroupRole('OWNER', 'ADMIN'),
  groupsController.addMembers,
);

router.delete(
  '/:groupId/members/:userId',
  validate({ params: groupMemberParamsSchema }),
  requireGroupMember,
  groupsController.removeMember,
);

router.patch(
  '/:groupId/members/:userId/role',
  validate({ params: groupMemberParamsSchema, body: updateMemberRoleSchema }),
  requireGroupRole('OWNER'),
  groupsController.updateMemberRole,
);

router.use('/:groupId/messages', messagesRouter);

export { router as groupsRouter };
