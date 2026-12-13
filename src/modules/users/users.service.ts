import { prisma } from '../../config/database';
import { BadRequestError } from '../../utils/errors';
import { PUBLIC_USER_SELECT } from '../auth/auth.service';
import { presenceService } from './presence.service';
import type { SearchUsersQuery } from './users.schema';

export const usersService = {
  async searchUsers(currentUserId: string, query: SearchUsersQuery) {
    if (query.cursor) {
      const cursorExists = await prisma.user.findUnique({
        where: { id: query.cursor },
        select: { id: true },
      });
      if (!cursorExists) {
        throw new BadRequestError('Invalid pagination cursor');
      }
    }

    const users = await prisma.user.findMany({
      where: {
        id: { not: currentUserId },
        OR: [
          { username: { contains: query.q, mode: 'insensitive' } },
          { displayName: { contains: query.q, mode: 'insensitive' } },
        ],
      },
      orderBy: [{ username: 'asc' }, { id: 'asc' }],
      take: query.limit + 1,
      ...(query.cursor
        ? {
            cursor: { id: query.cursor },
            skip: 1,
          }
        : {}),
      select: PUBLIC_USER_SELECT,
    });

    const hasMore = users.length > query.limit;
    const items = hasMore ? users.slice(0, query.limit) : users;
    const nextCursor = hasMore && items.length > 0 ? items[items.length - 1]!.id : null;

    const onlineMap = await presenceService.getOnlineStatusMap(items.map((u) => u.id));
    const enriched = items.map((user) => ({
      ...user,
      isOnline: onlineMap.get(user.id) ?? user.isOnline,
    }));

    return {
      users: enriched,
      nextCursor,
      hasMore,
    };
  },
};
