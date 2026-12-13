import type { Server as HttpServer } from 'node:http';
import { createAdapter } from '@socket.io/redis-adapter';
import type Redis from 'ioredis';
import { Server } from 'socket.io';
import { env } from '../config/env';
import { createRedisClient } from '../config/redis';
import { logger } from '../utils/logger';
import { socketAuthMiddleware } from './auth';
import { setSocketServer } from './emitter';
import { handleSocketConnection } from './handlers';

export interface SocketServerHandle {
  io: Server;
  close: () => Promise<void>;
}

export interface InitSocketOptions {
  enableRedisAdapter?: boolean;
}

export async function initSocketServer(
  httpServer: HttpServer,
  options: InitSocketOptions = {},
): Promise<SocketServerHandle> {
  const io = new Server(httpServer, {
    cors: {
      origin: env.CORS_ORIGINS,
      credentials: true,
    },
    transports: ['websocket', 'polling'],
    pingInterval: 25000,
    pingTimeout: 20000,
  });

  let pubClient: Redis | null = null;
  let subClient: Redis | null = null;

  if (options.enableRedisAdapter ?? true) {
    pubClient = createRedisClient('socket-pub', { maxRetriesPerRequest: null });
    subClient = createRedisClient('socket-sub', { maxRetriesPerRequest: null });

    await Promise.all([pubClient.connect(), subClient.connect()]);
    io.adapter(createAdapter(pubClient, subClient));
    logger.info('Socket.IO Redis adapter initialized');
  }

  io.use((socket, next) => {
    void socketAuthMiddleware(socket, next);
  });

  io.on('connection', (socket) => {
    void handleSocketConnection(io, socket).catch((error) => {
      logger.error({ err: error, socketId: socket.id }, 'Socket connection setup failed');
      socket.disconnect(true);
    });
  });

  setSocketServer(io);

  return {
    io,
    async close() {
      setSocketServer(null);
      await new Promise<void>((resolve) => {
        io.close(() => resolve());
      });
      await Promise.all([
        pubClient ? pubClient.quit().catch(() => pubClient?.disconnect()) : Promise.resolve(),
        subClient ? subClient.quit().catch(() => subClient?.disconnect()) : Promise.resolve(),
      ]);
      logger.info('Socket.IO server closed');
    },
  };
}
