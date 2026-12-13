import { prisma } from '../../config/database';
import { redis } from '../../config/redis';
import { logger } from '../../utils/logger';

const PRESENCE_TTL_SECONDS = 60 * 60 * 24;
const socketsKey = (userId: string) => `presence:sockets:${userId}`;
const onlineKey = (userId: string) => `presence:online:${userId}`;

export const presenceService = {
  async markSocketConnected(
    userId: string,
    socketId: string,
  ): Promise<{ becameOnline: boolean }> {
    try {
      const sKey = socketsKey(userId);
      const oKey = onlineKey(userId);

      const pipeline = redis.multi();
      pipeline.sadd(sKey, socketId);
      pipeline.expire(sKey, PRESENCE_TTL_SECONDS);
      pipeline.scard(sKey);
      pipeline.set(oKey, '1', 'EX', PRESENCE_TTL_SECONDS);
      const results = await pipeline.exec();

      const activeCount = Number(results?.[2]?.[1] ?? 1);
      const becameOnline = activeCount === 1;

      if (becameOnline) {
        await prisma.user.update({
          where: { id: userId },
          data: { isOnline: true },
        });
      }

      return { becameOnline };
    } catch (error) {
      logger.error({ err: error, userId }, 'Failed to mark socket connected in Redis');
      return { becameOnline: false };
    }
  },

  async markSocketDisconnected(
    userId: string,
    socketId: string,
  ): Promise<{ becameOffline: boolean; lastSeen: Date | null }> {
    try {
      const sKey = socketsKey(userId);
      const oKey = onlineKey(userId);

      await redis.srem(sKey, socketId);
      const remaining = await redis.scard(sKey);

      if (remaining <= 0) {
        await redis.del(sKey, oKey);
        const lastSeen = new Date();
        await prisma.user.update({
          where: { id: userId },
          data: { isOnline: false, lastSeen },
        });
        return { becameOffline: true, lastSeen };
      }

      return { becameOffline: false, lastSeen: null };
    } catch (error) {
      logger.error({ err: error, userId }, 'Failed to mark socket disconnected in Redis');
      return { becameOffline: false, lastSeen: null };
    }
  },

  async getOnlineStatusMap(userIds: string[]): Promise<Map<string, boolean>> {
    const result = new Map<string, boolean>();
    if (userIds.length === 0) return result;

    try {
      const keys = userIds.map(onlineKey);
      const values = await redis.mget(...keys);
      userIds.forEach((id, idx) => {
        if (values[idx] === '1') {
          result.set(id, true);
        } else if (values[idx] === null) {
          result.set(id, false);
        }
      });
    } catch (error) {
      logger.warn({ err: error }, 'Redis presence lookup failed; falling back to DB flags');
    }

    return result;
  },
};
