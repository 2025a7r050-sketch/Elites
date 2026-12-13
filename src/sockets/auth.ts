import type { Socket } from 'socket.io';
import { prisma } from '../config/database';
import { verifyAccessToken } from '../utils/jwt';
import { logger } from '../utils/logger';

export interface SocketUser {
  id: string;
  username: string;
}

declare module 'socket.io' {
  interface SocketData {
    user?: SocketUser;
  }
}

export async function socketAuthMiddleware(
  socket: Socket,
  next: (err?: Error) => void,
): Promise<void> {
  try {
    const rawToken = socket.handshake.auth?.token;
    if (typeof rawToken !== 'string' || rawToken.trim().length === 0) {
      next(new Error('Unauthorized: missing authentication token'));
      return;
    }

    const token = rawToken.startsWith('Bearer ')
      ? rawToken.slice('Bearer '.length).trim()
      : rawToken.trim();

    if (!token) {
      next(new Error('Unauthorized: empty authentication token'));
      return;
    }

    const payload = verifyAccessToken(token);

    const user = await prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, username: true },
    });

    if (!user) {
      next(new Error('Unauthorized: user no longer exists'));
      return;
    }

    socket.data.user = {
      id: user.id,
      username: user.username,
    };

    next();
  } catch (error) {
    logger.warn({ err: error, socketId: socket.id }, 'Socket authentication rejected');
    next(new Error('Unauthorized: invalid or expired token'));
  }
}
