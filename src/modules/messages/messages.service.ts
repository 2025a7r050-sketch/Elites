import type { GroupRole } from '@prisma/client';
import { prisma } from '../../config/database';
import { realtimeEmitter } from '../../sockets/emitter';
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../utils/errors';
import { sanitizeMessageText } from '../../utils/sanitize';
import { PUBLIC_USER_SELECT } from '../auth/auth.service';
import { mediaService } from '../media/media.service';
import type { ListMessagesQuery, SendMessageBody } from './messages.schema';
import { serializeMessage } from './messages.serializer';

export const messagesService = {
  async sendMessage(senderId: string, groupId: string, input: SendMessageBody) {
    const membership = await prisma.groupMember.findUnique({
      where: {
        groupId_userId: {
          groupId,
          userId: senderId,
        },
      },
      select: { id: true },
    });

    if (!membership) {
      const groupExists = await prisma.group.findUnique({
        where: { id: groupId },
        select: { id: true },
      });
      if (!groupExists) {
        throw new NotFoundError('Group not found');
      }
      throw new ForbiddenError('You must be a member of the group to send messages');
    }

    const sanitizedContent =
      input.content !== undefined ? sanitizeMessageText(input.content) : null;

    if (input.type === 'TEXT') {
      if (!sanitizedContent) {
        throw new ValidationError('Message content cannot be empty after sanitization');
      }

      const created = await prisma.message.create({
        data: {
          groupId,
          senderId,
          type: 'TEXT',
          content: sanitizedContent,
        },
        include: {
          sender: { select: PUBLIC_USER_SELECT },
        },
      });

      const serialized = await serializeMessage(created, input.clientNonce);
      realtimeEmitter.emitNewMessage(groupId, serialized);
      return serialized;
    }

    // IMAGE or VIDEO message: verify uploaded object belongs to target group & exists in S3
    const verifiedMedia = await mediaService.verifyUploadedGroupMedia(
      groupId,
      input.mediaKey!,
      input.type,
    );

    const verifiedThumbnailKey = input.thumbnailKey
      ? await mediaService.verifyUploadedThumbnail(groupId, input.thumbnailKey)
      : null;

    const created = await prisma.message.create({
      data: {
        groupId,
        senderId,
        type: input.type,
        content: sanitizedContent || null,
        mediaUrl: verifiedMedia.mediaKey,
        mediaMimeType: verifiedMedia.mimeType,
        mediaSizeBytes: verifiedMedia.sizeBytes,
        thumbnailUrl: verifiedThumbnailKey,
      },
      include: {
        sender: { select: PUBLIC_USER_SELECT },
      },
    });

    const serialized = await serializeMessage(created, input.clientNonce);
    realtimeEmitter.emitNewMessage(groupId, serialized);
    return serialized;
  },

  async listMessages(groupId: string, query: ListMessagesQuery) {
    let cursorRecord: { id: string; createdAt: Date } | null = null;

    if (query.cursor) {
      cursorRecord = await prisma.message.findFirst({
        where: {
          id: query.cursor,
          groupId,
          deletedAt: null,
        },
        select: { id: true, createdAt: true },
      });

      if (!cursorRecord) {
        throw new BadRequestError('Invalid cursor message for this group');
      }
    }

    const rows = await prisma.message.findMany({
      where: {
        groupId,
        deletedAt: null,
        ...(cursorRecord
          ? {
              OR: [
                { createdAt: { lt: cursorRecord.createdAt } },
                {
                  createdAt: cursorRecord.createdAt,
                  id: { lt: cursorRecord.id },
                },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
      include: {
        sender: { select: PUBLIC_USER_SELECT },
      },
    });

    const hasMore = rows.length > query.limit;
    const items = hasMore ? rows.slice(0, query.limit) : rows;
    const nextCursor = hasMore && items.length > 0 ? items[items.length - 1]!.id : null;

    const messages = await Promise.all(items.map((msg) => serializeMessage(msg)));

    return {
      messages,
      nextCursor,
      hasMore,
    };
  },

  async deleteMessage(
    groupId: string,
    messageId: string,
    actor: { userId: string; role?: GroupRole },
  ) {
    let actorRole = actor.role;

    if (!actorRole) {
      const membership = await prisma.groupMember.findUnique({
        where: {
          groupId_userId: {
            groupId,
            userId: actor.userId,
          },
        },
        select: { role: true },
      });

      if (!membership) {
        throw new ForbiddenError('You are not a member of this group');
      }
      actorRole = membership.role;
    }

    const message = await prisma.message.findFirst({
      where: {
        id: messageId,
        groupId,
        deletedAt: null,
      },
      select: {
        id: true,
        senderId: true,
      },
    });

    if (!message) {
      throw new NotFoundError('Message not found');
    }

    const canDelete =
      message.senderId === actor.userId ||
      actorRole === 'ADMIN' ||
      actorRole === 'OWNER';

    if (!canDelete) {
      throw new ForbiddenError(
        'Only the message sender, a group admin, or a group owner can delete this message',
      );
    }

    const deletedAt = new Date();
    await prisma.message.update({
      where: { id: messageId },
      data: { deletedAt },
    });

    const eventPayload = {
      groupId,
      messageId,
      deletedAt: deletedAt.toISOString(),
      deletedBy: actor.userId,
    };

    realtimeEmitter.emitMessageDeleted(groupId, eventPayload);

    return eventPayload;
  },
};
