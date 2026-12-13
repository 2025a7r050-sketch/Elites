import type { Server, Socket } from 'socket.io';
import { z } from 'zod';
import { prisma } from '../config/database';
import { redis } from '../config/redis';
import { socketMessageLimiter } from '../middleware/rateLimiter';
import { groupsService } from '../modules/groups/groups.service';
import {
  socketDeleteMessageSchema,
  socketSendMessageSchema,
} from '../modules/messages/messages.schema';
import { messagesService } from '../modules/messages/messages.service';
import { presenceService } from '../modules/users/presence.service';
import { AppError, ForbiddenError } from '../utils/errors';
import { logger } from '../utils/logger';
import { groupRoom, realtimeEmitter, userRoom } from './emitter';

const TYPING_TTL_SECONDS = 5;

const typingSchema = z.object({
  groupId: z.uuid('Invalid groupId'),
});

const socketAddMembersSchema = z.object({
  groupId: z.uuid('Invalid groupId'),
  userIds: z.array(z.uuid('Invalid userId')).min(1).max(50),
});

const socketRemoveMemberSchema = z.object({
  groupId: z.uuid('Invalid groupId'),
  userId: z.uuid('Invalid userId'),
});

export interface SocketAck<T = unknown> {
  ok: boolean;
  data?: T;
  error?: {
    code: string;
    message: string;
    details?: unknown;
  };
}

type AckFn = ((response: SocketAck) => void) | undefined;

function sendAck(ack: AckFn, payload: SocketAck): void {
  if (typeof ack === 'function') {
    ack(payload);
  }
}

function formatSocketError(err: unknown): NonNullable<SocketAck['error']> {
  if (err instanceof AppError) {
    return {
      code: err.code,
      message: err.message,
      ...(err.details !== undefined ? { details: err.details } : {}),
    };
  }
  return {
    code: 'INTERNAL_SERVER_ERROR',
    message: 'An internal server error occurred',
  };
}

function isRateLimiterRejection(err: unknown): err is { msBeforeNext: number } {
  return (
    typeof err === 'object' &&
    err !== null &&
    'msBeforeNext' in err &&
    typeof (err as { msBeforeNext: unknown }).msBeforeNext === 'number'
  );
}

async function verifyMembershipOrThrow(groupId: string, userId: string) {
  const membership = await prisma.groupMember.findUnique({
    where: {
      groupId_userId: {
        groupId,
        userId,
      },
    },
    select: {
      id: true,
      role: true,
    },
  });

  if (!membership) {
    throw new ForbiddenError('You are not a member of this group');
  }

  return membership;
}

export async function handleSocketConnection(_io: Server, socket: Socket): Promise<void> {
  const user = socket.data.user;
  if (!user) {
    socket.disconnect(true);
    return;
  }

  const userId = user.id;

  // Join personal room for cluster-wide room management when group memberships change
  await socket.join(userRoom(userId));

  // Auto-join all group rooms the user belongs to
  const memberships = await prisma.groupMember.findMany({
    where: { userId },
    select: { groupId: true },
  });
  const groupIds = memberships.map((m) => m.groupId);

  if (groupIds.length > 0) {
    await socket.join(groupIds.map(groupRoom));
  }

  const { becameOnline } = await presenceService.markSocketConnected(userId, socket.id);
  if (becameOnline && groupIds.length > 0) {
    realtimeEmitter.emitPresenceUpdate(groupIds, {
      userId,
      isOnline: true,
      lastSeen: null,
    });
  }

  socket.on('message:send', async (rawPayload: unknown, ack?: AckFn) => {
    try {
      try {
        await socketMessageLimiter.consume(userId, 1);
      } catch (rateErr) {
        if (isRateLimiterRejection(rateErr)) {
          const retryAfterSeconds = Math.max(1, Math.ceil(rateErr.msBeforeNext / 1000));
          sendAck(ack, {
            ok: false,
            error: {
              code: 'RATE_LIMIT_EXCEEDED',
              message: 'Message rate limit exceeded. Slow down.',
              details: { retryAfterSeconds },
            },
          });
          return;
        }
        throw rateErr;
      }

      const parsed = socketSendMessageSchema.safeParse(rawPayload);
      if (!parsed.success) {
        sendAck(ack, {
          ok: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Invalid message payload',
            details: parsed.error.issues.map((i) => ({
              path: i.path.join('.'),
              message: i.message,
            })),
          },
        });
        return;
      }

      const { groupId, ...messageBody } = parsed.data;
      const savedMessage = await messagesService.sendMessage(userId, groupId, messageBody);

      sendAck(ack, {
        ok: true,
        data: {
          id: savedMessage.id,
          createdAt: savedMessage.createdAt,
          message: savedMessage,
        },
      });
    } catch (error) {
      logger.warn({ err: error, userId, socketId: socket.id }, 'Socket message:send failed');
      sendAck(ack, {
        ok: false,
        error: formatSocketError(error),
      });
    }
  });

  socket.on('message:delete', async (rawPayload: unknown, ack?: AckFn) => {
    try {
      const parsed = socketDeleteMessageSchema.safeParse(rawPayload);
      if (!parsed.success) {
        sendAck(ack, {
          ok: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Invalid message:delete payload',
            details: parsed.error.issues.map((i) => ({
              path: i.path.join('.'),
              message: i.message,
            })),
          },
        });
        return;
      }

      const result = await messagesService.deleteMessage(
        parsed.data.groupId,
        parsed.data.messageId,
        { userId },
      );

      sendAck(ack, { ok: true, data: result });
    } catch (error) {
      logger.warn({ err: error, userId, socketId: socket.id }, 'Socket message:delete failed');
      sendAck(ack, {
        ok: false,
        error: formatSocketError(error),
      });
    }
  });

  socket.on('typing:start', async (rawPayload: unknown) => {
    try {
      const parsed = typingSchema.safeParse(rawPayload);
      if (!parsed.success) return;

      const { groupId } = parsed.data;
      await verifyMembershipOrThrow(groupId, userId);

      // Ephemeral Redis key with short TTL — never persisted to PostgreSQL
      await redis.set(`typing:${groupId}:${userId}`, '1', 'EX', TYPING_TTL_SECONDS).catch((err) => {
        logger.debug({ err, groupId, userId }, 'Redis typing:start write skipped');
      });

      socket.to(groupRoom(groupId)).emit('typing:start', {
        groupId,
        userId,
        username: user.username,
      });
    } catch (error) {
      logger.debug({ err: error, userId, socketId: socket.id }, 'Socket typing:start ignored');
    }
  });

  socket.on('typing:stop', async (rawPayload: unknown) => {
    try {
      const parsed = typingSchema.safeParse(rawPayload);
      if (!parsed.success) return;

      const { groupId } = parsed.data;
      await verifyMembershipOrThrow(groupId, userId);

      await redis.del(`typing:${groupId}:${userId}`).catch((err) => {
        logger.debug({ err, groupId, userId }, 'Redis typing:stop delete skipped');
      });

      socket.to(groupRoom(groupId)).emit('typing:stop', {
        groupId,
        userId,
        username: user.username,
      });
    } catch (error) {
      logger.debug({ err: error, userId, socketId: socket.id }, 'Socket typing:stop ignored');
    }
  });

  socket.on('group:member_added', async (rawPayload: unknown, ack?: AckFn) => {
    try {
      const parsed = socketAddMembersSchema.safeParse(rawPayload);
      if (!parsed.success) {
        sendAck(ack, {
          ok: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Invalid group:member_added payload',
          },
        });
        return;
      }

      const membership = await verifyMembershipOrThrow(parsed.data.groupId, userId);
      if (membership.role !== 'OWNER' && membership.role !== 'ADMIN') {
        throw new ForbiddenError('Only group owners or admins can add members');
      }

      const result = await groupsService.addMembers(
        parsed.data.groupId,
        userId,
        parsed.data.userIds,
      );
      sendAck(ack, { ok: true, data: result });
    } catch (error) {
      logger.warn({ err: error, userId }, 'Socket group:member_added failed');
      sendAck(ack, { ok: false, error: formatSocketError(error) });
    }
  });

  socket.on('group:member_removed', async (rawPayload: unknown, ack?: AckFn) => {
    try {
      const parsed = socketRemoveMemberSchema.safeParse(rawPayload);
      if (!parsed.success) {
        sendAck(ack, {
          ok: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Invalid group:member_removed payload',
          },
        });
        return;
      }

      const membership = await verifyMembershipOrThrow(parsed.data.groupId, userId);
      const result = await groupsService.removeMember(
        parsed.data.groupId,
        { userId, role: membership.role },
        parsed.data.userId,
      );
      sendAck(ack, { ok: true, data: result });
    } catch (error) {
      logger.warn({ err: error, userId }, 'Socket group:member_removed failed');
      sendAck(ack, { ok: false, error: formatSocketError(error) });
    }
  });

  socket.on('disconnect', async () => {
    try {
      const latestMemberships = await prisma.groupMember.findMany({
        where: { userId },
        select: { groupId: true },
      });
      const currentGroupIds = latestMemberships.map((m) => m.groupId);

      const { becameOffline, lastSeen } = await presenceService.markSocketDisconnected(
        userId,
        socket.id,
      );

      if (becameOffline && lastSeen && currentGroupIds.length > 0) {
        realtimeEmitter.emitPresenceUpdate(currentGroupIds, {
          userId,
          isOnline: false,
          lastSeen: lastSeen.toISOString(),
        });
      }
    } catch (error) {
      logger.error({ err: error, userId, socketId: socket.id }, 'Error during socket disconnect');
    }
  });
}
