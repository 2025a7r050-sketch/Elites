import type { Request, Response } from 'express';
import { getValidatedBody, getValidatedParams } from '../../middleware/validate';
import { UnauthorizedError } from '../../utils/errors';
import type {
  AddMembersInput,
  CreateGroupInput,
  UpdateMemberRoleInput,
} from './groups.schema';
import { groupsService } from './groups.service';

export const groupsController = {
  async create(req: Request, res: Response): Promise<void> {
    if (!req.user) throw new UnauthorizedError();
    const body = getValidatedBody<CreateGroupInput>(req);
    const group = await groupsService.createGroup(req.user.id, body);

    res.status(201).json({
      success: true,
      data: { group },
    });
  },

  async list(req: Request, res: Response): Promise<void> {
    if (!req.user) throw new UnauthorizedError();
    const groups = await groupsService.listUserGroups(req.user.id);

    res.status(200).json({
      success: true,
      data: { groups },
    });
  },

  async getById(req: Request, res: Response): Promise<void> {
    const { groupId } = getValidatedParams<{ groupId: string }>(req);
    const group = await groupsService.getGroupDetails(groupId);

    res.status(200).json({
      success: true,
      data: { group },
    });
  },

  async addMembers(req: Request, res: Response): Promise<void> {
    if (!req.user) throw new UnauthorizedError();
    const { groupId } = getValidatedParams<{ groupId: string }>(req);
    const { userIds } = getValidatedBody<AddMembersInput>(req);

    const result = await groupsService.addMembers(groupId, req.user.id, userIds);
    res.status(201).json({
      success: true,
      data: result,
    });
  },

  async removeMember(req: Request, res: Response): Promise<void> {
    if (!req.user || !req.groupMembership) throw new UnauthorizedError();
    const { groupId, userId } = getValidatedParams<{ groupId: string; userId: string }>(req);

    const result = await groupsService.removeMember(
      groupId,
      { userId: req.user.id, role: req.groupMembership.role },
      userId,
    );

    res.status(200).json({
      success: true,
      data: result,
    });
  },

  async updateMemberRole(req: Request, res: Response): Promise<void> {
    if (!req.user) throw new UnauthorizedError();
    const { groupId, userId } = getValidatedParams<{ groupId: string; userId: string }>(req);
    const { role } = getValidatedBody<UpdateMemberRoleInput>(req);

    const member = await groupsService.updateMemberRole(groupId, req.user.id, userId, role);
    res.status(200).json({
      success: true,
      data: { member },
    });
  },
};
