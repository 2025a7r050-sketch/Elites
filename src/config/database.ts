import { PrismaClient } from '@prisma/client';
import { env } from './env';
import { logger } from '../utils/logger';

declare global {
  // eslint-disable-next-line no-var
  var __elitesPrisma: PrismaClient | undefined;
}

export const prisma: PrismaClient =
  globalThis.__elitesPrisma ??
  new PrismaClient({
    log: [
      { level: 'warn', emit: 'event' },
      { level: 'error', emit: 'event' },
    ],
  });

if (env.NODE_ENV !== 'production') {
  globalThis.__elitesPrisma = prisma;
}

type PrismaLogEmitter = {
  $on: (event: 'warn' | 'error', cb: (e: { message: string }) => void) => void;
};

(prisma as unknown as PrismaLogEmitter).$on('warn', (event) => {
  logger.warn({ prismaMessage: event.message }, 'Prisma warning');
});

(prisma as unknown as PrismaLogEmitter).$on('error', (event) => {
  logger.error({ prismaMessage: event.message }, 'Prisma error');
});

export async function connectDatabase(): Promise<void> {
  await prisma.$connect();
  logger.info('PostgreSQL connection established');
}

export async function disconnectDatabase(): Promise<void> {
  await prisma.$disconnect();
  logger.info('PostgreSQL connection closed');
}

export async function checkDatabaseHealth(): Promise<boolean> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return true;
  } catch (error) {
    logger.error({ err: error }, 'Database health check failed');
    return false;
  }
}
