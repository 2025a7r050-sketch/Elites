import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { memDb } from './helpers/mockModules';
import { createApp } from '../src/app';

let phoneCounter = 2000;

async function registerUser(app: ReturnType<typeof createApp>, username: string) {
  memDb.redisRateLimits.clear();
  phoneCounter += 1;
  const phoneNumber = `+1415555${phoneCounter}`;

  await request(app)
    .post('/api/v1/auth/otp/request')
    .send({ phoneNumber })
    .expect(200);
  const code = memDb.sentOtps[memDb.sentOtps.length - 1]!.code;

  const verify = await request(app)
    .post('/api/v1/auth/otp/verify')
    .send({ phoneNumber, code })
    .expect(200);

  const res = await request(app)
    .post('/api/v1/auth/otp/complete-profile')
    .send({
      onboardingToken: verify.body.data.onboardingToken,
      username,
      displayName: username.toUpperCase(),
    })
    .expect(201);

  return {
    id: res.body.data.user.id as string,
    token: res.body.data.accessToken as string,
  };
}

describe('Media Presign Pipeline, XSS Sanitization & Message Pagination', () => {
  const app = createApp();

  beforeEach(() => {
    memDb.reset();
  });

  it('enforces MIME whitelist, file size limits, and membership on /media/presign', async () => {
    const owner = await registerUser(app, 'media_owner');
    const outsider = await registerUser(app, 'media_outsider');

    const groupRes = await request(app)
      .post('/api/v1/groups')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: 'Media Group' })
      .expect(201);
    const groupId = groupRes.body.data.group.id as string;

    // Non-member denied
    await request(app)
      .post('/api/v1/media/presign')
      .set('Authorization', `Bearer ${outsider.token}`)
      .send({
        groupId,
        fileName: 'photo.jpg',
        mimeType: 'image/jpeg',
        fileSizeBytes: 1024,
      })
      .expect(403);

    // Disallowed MIME rejected
    await request(app)
      .post('/api/v1/media/presign')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        groupId,
        fileName: 'payload.svg',
        mimeType: 'image/svg+xml',
        fileSizeBytes: 1024,
      })
      .expect(400);

    // Path traversal filename rejected
    await request(app)
      .post('/api/v1/media/presign')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        groupId,
        fileName: '../secret.png',
        mimeType: 'image/png',
        fileSizeBytes: 1024,
      })
      .expect(400);

    // Oversized image (>10MB) rejected
    await request(app)
      .post('/api/v1/media/presign')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        groupId,
        fileName: 'huge.png',
        mimeType: 'image/png',
        fileSizeBytes: 15 * 1024 * 1024,
      })
      .expect(413);

    // Valid image presign
    const presignRes = await request(app)
      .post('/api/v1/media/presign')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        groupId,
        fileName: 'vacation.png',
        mimeType: 'image/png',
        fileSizeBytes: 250_000,
      })
      .expect(200);

    expect(presignRes.body.data.mediaKey).toMatch(
      new RegExp(`^groups/${groupId}/[0-9a-f-]{36}\\.png$`),
    );
    expect(presignRes.body.data.expiresInSeconds).toBe(60);
    expect(presignRes.body.data.uploadUrl).toContain('X-Amz-Expires=60');
  });

  it('verifies uploaded S3 media ownership/existence and returns signed GET URLs', async () => {
    const owner = await registerUser(app, 's3_owner');

    const groupA = (
      await request(app)
        .post('/api/v1/groups')
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ name: 'Group A' })
        .expect(201)
    ).body.data.group.id as string;

    const groupB = (
      await request(app)
        .post('/api/v1/groups')
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ name: 'Group B' })
        .expect(201)
    ).body.data.group.id as string;

    const presignA = (
      await request(app)
        .post('/api/v1/media/presign')
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          groupId: groupA,
          fileName: 'clip.mp4',
          mimeType: 'video/mp4',
          fileSizeBytes: 5_000_000,
        })
        .expect(200)
    ).body.data;

    // Attempting to send before S3 upload fails
    await request(app)
      .post(`/api/v1/groups/${groupA}/messages`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        type: 'VIDEO',
        mediaKey: presignA.mediaKey,
      })
      .expect(400);

    // Simulate direct client upload to S3
    memDb.s3Objects.set(presignA.mediaKey, {
      key: presignA.mediaKey,
      contentType: 'video/mp4',
      contentLength: 5_000_000,
    });

    // Cross-group IDOR check: using Group A's mediaKey inside Group B is forbidden
    await request(app)
      .post(`/api/v1/groups/${groupB}/messages`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        type: 'VIDEO',
        mediaKey: presignA.mediaKey,
      })
      .expect(403);

    // MIME mismatch: sending VIDEO object as IMAGE fails
    await request(app)
      .post(`/api/v1/groups/${groupA}/messages`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        type: 'IMAGE',
        mediaKey: presignA.mediaKey,
      })
      .expect(400);

    // Valid VIDEO send returns signed read URL
    const sent = await request(app)
      .post(`/api/v1/groups/${groupA}/messages`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        type: 'VIDEO',
        mediaKey: presignA.mediaKey,
        content: 'Check out <b>this</b> demo!',
      })
      .expect(201);

    expect(sent.body.data.message.mediaUrl).toContain('X-Amz-Expires=300');
    expect(sent.body.data.message.content).toBe('Check out this demo!');
  });

  it('sanitizes XSS, supports reverse-chronological cursor pagination, and enforces soft-delete RBAC', async () => {
    const owner = await registerUser(app, 'msg_owner');
    const member1 = await registerUser(app, 'msg_member1');
    const member2 = await registerUser(app, 'msg_member2');

    const groupId = (
      await request(app)
        .post('/api/v1/groups')
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ name: 'Chat Room', memberIds: [member1.id, member2.id] })
        .expect(201)
    ).body.data.group.id as string;

    // Pure XSS payload rejected after sanitization
    await request(app)
      .post(`/api/v1/groups/${groupId}/messages`)
      .set('Authorization', `Bearer ${member1.token}`)
      .send({ type: 'TEXT', content: '<script>alert(1)</script>' })
      .expect(400);

    const m1 = (
      await request(app)
        .post(`/api/v1/groups/${groupId}/messages`)
        .set('Authorization', `Bearer ${member1.token}`)
        .send({ type: 'TEXT', content: 'First <img src=x onerror=alert(1)>msg' })
        .expect(201)
    ).body.data.message;
    expect(m1.content).toBe('First msg');

    const m2 = (
      await request(app)
        .post(`/api/v1/groups/${groupId}/messages`)
        .set('Authorization', `Bearer ${member2.token}`)
        .send({ type: 'TEXT', content: 'Second msg' })
        .expect(201)
    ).body.data.message;

    // Cursor pagination (newest first): page 1 limit 2 -> [m2, m1]
    const page1 = await request(app)
      .get(`/api/v1/groups/${groupId}/messages?limit=2`)
      .set('Authorization', `Bearer ${member1.token}`)
      .expect(200);

    expect(page1.body.data.messages.map((m: { id: string }) => m.id)).toEqual([m2.id, m1.id]);
    expect(page1.body.data.hasMore).toBe(true);

    // Page 2 fetches initial SYSTEM creation message
    const page2 = await request(app)
      .get(`/api/v1/groups/${groupId}/messages?limit=2&cursor=${page1.body.data.nextCursor}`)
      .set('Authorization', `Bearer ${member1.token}`)
      .expect(200);
    expect(page2.body.data.messages).toHaveLength(1);
    expect(page2.body.data.messages[0].type).toBe('SYSTEM');
    expect(page2.body.data.hasMore).toBe(false);

    // member1 cannot delete member2's message
    await request(app)
      .delete(`/api/v1/groups/${groupId}/messages/${m2.id}`)
      .set('Authorization', `Bearer ${member1.token}`)
      .expect(403);

    // Owner can soft-delete member2's message
    await request(app)
      .delete(`/api/v1/groups/${groupId}/messages/${m2.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);

    const afterDelete = await request(app)
      .get(`/api/v1/groups/${groupId}/messages?limit=10`)
      .set('Authorization', `Bearer ${member1.token}`)
      .expect(200);

    expect(
      afterDelete.body.data.messages.some((m: { id: string }) => m.id === m2.id),
    ).toBe(false);
  });
});
