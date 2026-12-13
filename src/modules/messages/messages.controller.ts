import type { Request, Response } from 'express';
import {
  getValidatedBody,
  getValidatedParams,
  getValidatedQuery,
} from '../../middleware/validate';
import { UnauthorizedError } from '../../utils/errors';
import type { ListMessagesQuery, SendMessageBody } from './messages.schema';
import { messagesService } from './messages.service';

export const messagesController = {
  async list(req: Request, res: Response): Promise<void> {
    const { groupId } = getValidatedParams<{ groupId: string }>(req);
    const query = getValidatedQuery<ListMessagesQuery>(req);

    const result = await messagesService.listMessages(groupId, query);
    res.status(200).json({
      success: true,
      data: result,
    });
  },

  async create(req: Request, res: Response): Promise<void> {
    if (!req.user) {
      throw new UnauthorizedError();
    }
    const { groupId } = getValidatedParams<{ groupId: string }>(req);
    const body = getValidatedBody<SendMessageBody>(req);

    const message = await messagesService.sendMessage(req.user.id, groupId, body);
    res.status(201).json({
      success: true,
      data: { message },
    });
  },

  async remove(req: Request, res: Response): Promise<void> {
    if (!req.user || !req.groupMembership) {
      throw new UnauthorizedError();
    }
    const { groupId, messageId } = getValidatedParams<{
      groupId: string;
      messageId: string;
    }>(req);

    const result = await messagesService.deleteMessage(groupId, messageId, {
      userId: req.user.id,
      role: req.groupMembership.role,
    });

    res.status(200).json({
      success: true,
      data: result,
    });
  },
};
