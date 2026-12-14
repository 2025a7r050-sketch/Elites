import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { memDb } from './helpers/mockModules';
import { createApp } from '../src/app';

let emailCounter = 1000;

async function registerUser(
  app: ReturnType<typeof createApp>,
  username: string,
  displayName: string,
) {
  memDb.redisRateLimits.clear();
  emailCounter += 1;
  const email = `groupuser${emailCounter}@example.com`;

  await request(app)
    .post('/api/v1/auth/otp/request')
    .send({ email })
    .expect(200);
  const code = memDb.sentOtps[memDb.sentOtps.length - 1]!.code;

  const verify = await request(app)
    .post('/api/v1/auth/otp/verify')
    .send({ email, code })
    .expect(200);

  const res = await request(app)
    .post('/api/v1/auth/otp/complete-profile')
    .send({
      onboardingToken: verify.body.data.onboardingToken,
      username,
      displayName,
    })
    .expect(201);

  return {
    id: res.body.data.user.id as string,
    token: res.body.data.accessToken as string,
    username,
  };
}

describe('Users Search, Groups, RBAC & IDOR Prevention', () => {
  const app = createApp();

  beforeEach(() => {
    memDb.reset();
  });

  it('searches users with cursor pagination and omits sensitive fields', async () => {
    const alice = await registerUser(app, 'alice', 'Alice Alpha');
    await registerUser(app, 'bob_eng', 'Bob Builder');
    await registerUser(app, 'bobby_dev', 'Bobby Dev');
    await registerUser(app, 'bobcat', 'Bobcat');

    const page1 = await request(app)
      .get('/api/v1/users/search?q=bob&limit=2')
      .set('Authorization', `Bearer ${alice.token}`)
      .expect(200);

    expect(page1.body.data.users).toHaveLength(2);
    expect(page1.body.data.hasMore).toBe(true);
    expect(page1.body.data.nextCursor).toBeTruthy();
    expect(page1.body.data.users[0].email).toBeUndefined();
    expect(page1.body.data.users[0].googleSub).toBeUndefined();
    expect(page1.body.data.users[0].emailVerified).toBeUndefined();
    expect(page1.body.data.users[0].passwordHash).toBeUndefined();

    const page2 = await request(app)
      .get(`/api/v1/users/search?q=bob&limit=2&cursor=${page1.body.data.nextCursor}`)
      .set('Authorization', `Bearer ${alice.token}`)
      .expect(200);

    expect(page2.body.data.users).toHaveLength(1);
    expect(page2.body.data.hasMore).toBe(false);
    expect(page2.body.data.nextCursor).toBeNull();
  });

  it('enforces group membership, RBAC roles, and last-owner protection', async () => {
    const owner = await registerUser(app, 'owner', 'Owner');
    const admin = await registerUser(app, 'admin', 'Admin');
    const member = await registerUser(app, 'member', 'Member');
    const outsider = await registerUser(app, 'outsider', 'Outsider');

    // Create group with initial member
    const createRes = await request(app)
      .post('/api/v1/groups')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        name: 'Core Elites',
        description: 'Private engineering room',
        memberIds: [admin.id],
      })
      .expect(201);

    const groupId = createRes.body.data.group.id as string;

    // Non-member IDOR attempt blocked with 403
    await request(app)
      .get(`/api/v1/groups/${groupId}`)
      .set('Authorization', `Bearer ${outsider.token}`)
      .expect(403);

    // Promote admin (OWNER only)
    await request(app)
      .patch(`/api/v1/groups/${groupId}/members/${admin.id}/role`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ role: 'ADMIN' })
      .expect(200);

    // Admin adds regular member
    await request(app)
      .post(`/api/v1/groups/${groupId}/members`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ userIds: [member.id] })
      .expect(201);

    // Regular member cannot add members or change roles
    await request(app)
      .post(`/api/v1/groups/${groupId}/members`)
      .set('Authorization', `Bearer ${member.token}`)
      .send({ userIds: [outsider.id] })
      .expect(403);

    await request(app)
      .patch(`/api/v1/groups/${groupId}/members/${member.id}/role`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ role: 'OWNER' })
      .expect(403);

    // Admin cannot remove OWNER
    await request(app)
      .delete(`/api/v1/groups/${groupId}/members/${owner.id}`)
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(403);

    // Last owner cannot leave or be demoted without transferring ownership
    const lastOwnerLeave = await request(app)
      .delete(`/api/v1/groups/${groupId}/members/${owner.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(409);
    expect(lastOwnerLeave.body.error.code).toBe('CONFLICT');

    await request(app)
      .patch(`/api/v1/groups/${groupId}/members/${owner.id}/role`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ role: 'MEMBER' })
      .expect(409);

    // Transfer ownership to admin, then original owner can leave
    await request(app)
      .patch(`/api/v1/groups/${groupId}/members/${admin.id}/role`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ role: 'OWNER' })
      .expect(200);

    await request(app)
      .delete(`/api/v1/groups/${groupId}/members/${owner.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);

    // Original owner is now excluded from group
    await request(app)
      .get(`/api/v1/groups/${groupId}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(403);
  });

  it('lists user groups sorted by most recent message timestamp', async () => {
    const alice = await registerUser(app, 'alice_g', 'Alice G');

    const g1 = await request(app)
      .post('/api/v1/groups')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ name: 'Group One' })
      .expect(201);

    const g2 = await request(app)
      .post('/api/v1/groups')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ name: 'Group Two' })
      .expect(201);

    // Post a new message in Group One so it moves ahead of Group Two
    await request(app)
      .post(`/api/v1/groups/${g1.body.data.group.id}/messages`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ type: 'TEXT', content: 'Latest activity in Group One' })
      .expect(201);

    const listRes = await request(app)
      .get('/api/v1/groups')
      .set('Authorization', `Bearer ${alice.token}`)
      .expect(200);

    expect(listRes.body.data.groups).toHaveLength(2);
    expect(listRes.body.data.groups[0].id).toBe(g1.body.data.group.id);
    expect(listRes.body.data.groups[0].lastMessage.content).toBe('Latest activity in Group One');
    expect(listRes.body.data.groups[1].id).toBe(g2.body.data.group.id);
  });
});
