import { vi } from 'vitest';
import { InMemoryDatabase } from './inMemoryInfra';

export const memDb = new InMemoryDatabase();

vi.mock('../../src/config/database', () => {
  const prismaMock = memDb.createPrismaMock();
  return {
    prisma: prismaMock,
    connectDatabase: vi.fn().mockResolvedValue(undefined),
    disconnectDatabase: vi.fn().mockResolvedValue(undefined),
    checkDatabaseHealth: vi.fn().mockResolvedValue(true),
  };
});

vi.mock('../../src/config/redis', () => {
  const redisMock = memDb.createRedisMock();
  return {
    redis: redisMock,
    createRedisClient: vi.fn(() => memDb.createRedisMock()),
    connectRedis: vi.fn().mockResolvedValue(undefined),
    disconnectRedis: vi.fn().mockResolvedValue(undefined),
    checkRedisHealth: vi.fn().mockResolvedValue(true),
  };
});

vi.mock('../../src/config/s3', () => ({
  s3Client: {
    send: vi.fn(async (command: { constructor: { name: string }; input: { Key?: string } }) => {
      const key = command.input?.Key;
      if (!key) {
        throw new Error('Missing S3 Key');
      }
      const obj = memDb.s3Objects.get(key);
      if (!obj) {
        const notFound = Object.assign(new Error('NotFound'), {
          name: 'NotFound',
          $metadata: { httpStatusCode: 404 },
        });
        throw notFound;
      }
      return {
        ContentType: obj.contentType,
        ContentLength: obj.contentLength,
      };
    }),
  },
}));

vi.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: vi.fn(
    async (
      _client: unknown,
      command: { input: { Bucket?: string; Key?: string } },
      opts?: { expiresIn?: number },
    ) => {
      const bucket = command.input?.Bucket ?? 'elites-test-bucket';
      const key = command.input?.Key ?? 'unknown';
      const expiresIn = opts?.expiresIn ?? 60;
      return `https://s3.mock.local/${bucket}/${key}?X-Amz-Expires=${expiresIn}&X-Amz-Signature=mock`;
    },
  ),
}));

vi.mock('../../src/modules/auth/sms.provider', () => ({
  smsProvider: {
    sendOtp: vi.fn(async (phoneNumber: string, code: string) => {
      memDb.sentOtps.push({ phoneNumber, code });
    }),
  },
}));
