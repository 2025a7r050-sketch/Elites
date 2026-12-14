import http from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { io as ioc, type Socket as ClientSocket } from 'socket.io-client';
import request from 'supertest';
import { memDb } from './helpers/mockModules';
import { createApp } from '../src/app';
import { initSocketServer, type SocketServerHandle } from '../src/sockets';

function waitForEvent<T = any>(socket: ClientSocket, event: string, timeoutMs = 4000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for socket event "${event}"`));
    }, timeoutMs);
    socket.once(event, (data: T) => {
      clearTimeout(timer);
      resolve(data);
    });
  });
}

async function connectSocket(port: number, token?: string): Promise<ClientSocket> {
  const client = ioc(`http://127.0.0.1:${port}`, {
    transports: ['websocket'],
    autoConnect: false,
    auth: token ? { token } : undefined,
  });

  await new Promise<void>((resolve, reject) => {
    client.once('connect', () => resolve());
    client.once('connect_error', (err) => reject(err));
    client.connect();
  });

  return client;
}

describe('Socket.IO Real-Time Engine, Presence & Room Sync', () => {
  let app: ReturnType<typeof createApp>;
  let httpServer: http.Server;
  let socketHandle: SocketServerHandle;
  let port: number;
  const openClients: ClientSocket[] = [];

  beforeEach(async () => {
    memDb.reset();
    app = createApp();
    httpServer = http.createServer(app);
    socketHandle = await initSocketServer(httpServer, { enableRedisAdapter: false });

    await new Promise<void>((resolve) => {
      httpServer.listen(0, '127.0.0.1', () => {
        const addr = httpServer.address();
        port = typeof addr === 'object' && addr ? addr.port : 0;
        resolve();
      });
    });
  });

  afterEach(async () => {
    for (const c of openClients.splice(0)) {
      if (c.connected) c.disconnect();
    }
    await socketHandle.close();
    await new Promise<void>((resolve) => {
      httpServer.close(() => resolve());
    });
  });

  let socketPhoneCounter = 3000;

  async function registerUser(username: string) {
    memDb.redisRateLimits.clear();
    socketPhoneCounter += 1;
    const phoneNumber = `+1415555${socketPhoneCounter}`;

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
        displayName: username,
      })
      .expect(201);
    return {
      id: res.body.data.user.id as string,
      token: res.body.data.accessToken as string,
    };
  }

  it('rejects unauthenticated sockets immediately', async () => {
    await expect(connectSocket(port)).rejects.toThrow(/Unauthorized/);
    await expect(connectSocket(port, 'invalid.jwt.token')).rejects.toThrow(/Unauthorized/);
  });

  it('auto-joins group rooms, delivers messages with ack, handles typing, deletion, dynamic room sync & presence', async () => {
    const alice = await registerUser('ws_alice');
    const bob = await registerUser('ws_bob');
    const carol = await registerUser('ws_carol');

    const groupId = (
      await request(app)
        .post('/api/v1/groups')
        .set('Authorization', `Bearer ${alice.token}`)
        .send({ name: 'Realtime Squad', memberIds: [bob.id] })
        .expect(201)
    ).body.data.group.id as string;

    const aliceSocket = await connectSocket(port, alice.token);
    openClients.push(aliceSocket);

    const aliceSeesBobOnline = waitForEvent(aliceSocket, 'presence:update');
    const bobSocket = await connectSocket(port, bob.token);
    openClients.push(bobSocket);

    const onlineEvt = await aliceSeesBobOnline;
    expect(onlineEvt).toMatchObject({ userId: bob.id, isOnline: true, lastSeen: null });

    // Send message with acknowledgment callback
    const bobReceivesMsg = waitForEvent(bobSocket, 'message:new');
    const ackRes = await new Promise<any>((resolve) => {
      aliceSocket.emit(
        'message:send',
        { groupId, type: 'TEXT', content: 'Hello <b>Bob</b>!', clientNonce: 'n-1' },
        resolve,
      );
    });

    expect(ackRes.ok).toBe(true);
    expect(ackRes.data.id).toEqual(expect.any(String));
    expect(ackRes.data.createdAt).toBeTruthy();

    const pushedMsg = await bobReceivesMsg;
    expect(pushedMsg.content).toBe('Hello Bob!');
    expect(pushedMsg.clientNonce).toBe('n-1');

    // Ephemeral typing indicator (never written to DB)
    const msgCountBeforeTyping = memDb.messages.length;
    const bobSeesTyping = waitForEvent(bobSocket, 'typing:start');
    aliceSocket.emit('typing:start', { groupId });
    const typingEvt = await bobSeesTyping;
    expect(typingEvt).toMatchObject({ groupId, userId: alice.id, username: 'ws_alice' });
    expect(memDb.messages.length).toBe(msgCountBeforeTyping);

    // Carol (non-member) cannot send messages into the group
    const carolSocket = await connectSocket(port, carol.token);
    openClients.push(carolSocket);
    const carolAck = await new Promise<any>((resolve) => {
      carolSocket.emit(
        'message:send',
        { groupId, type: 'TEXT', content: 'Sneaky IDOR' },
        resolve,
      );
    });
    expect(carolAck.ok).toBe(false);
    expect(carolAck.error.code).toBe('FORBIDDEN');

    // Add Carol via REST -> her live socket dynamically joins group room
    const carolJoinedEvt = waitForEvent(carolSocket, 'group:member_added');
    await request(app)
      .post(`/api/v1/groups/${groupId}/members`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ userIds: [carol.id] })
      .expect(201);
    await carolJoinedEvt;

    // Now Carol receives new messages in real time
    const carolReceivesMsg = waitForEvent(carolSocket, 'message:new');
    await new Promise<any>((resolve) => {
      aliceSocket.emit(
        'message:send',
        { groupId, type: 'TEXT', content: 'Welcome Carol!' },
        resolve,
      );
    });
    const carolMsg = await carolReceivesMsg;
    expect(carolMsg.content).toBe('Welcome Carol!');

    // Soft-delete message via socket
    const bobSeesDelete = waitForEvent(bobSocket, 'message:deleted');
    const delAck = await new Promise<any>((resolve) => {
      aliceSocket.emit('message:delete', { groupId, messageId: carolMsg.id }, resolve);
    });
    expect(delAck.ok).toBe(true);
    const delEvt = await bobSeesDelete;
    expect(delEvt.messageId).toBe(carolMsg.id);

    // Remove Carol via REST -> Carol receives removal and leaves room immediately
    const carolRemovedEvt = waitForEvent(carolSocket, 'group:member_removed');
    await request(app)
      .delete(`/api/v1/groups/${groupId}/members/${carol.id}`)
      .set('Authorization', `Bearer ${alice.token}`)
      .expect(200);
    await carolRemovedEvt;

    // Wait briefly for room leave propagation, then verify Carol no longer receives messages
    let receivedAfterRemoval = false;
    carolSocket.on('message:new', () => {
      receivedAfterRemoval = true;
    });
    await new Promise<any>((resolve) => {
      aliceSocket.emit(
        'message:send',
        { groupId, type: 'TEXT', content: 'Private after Carol left' },
        resolve,
      );
    });
    await new Promise((r) => setTimeout(r, 80));
    expect(receivedAfterRemoval).toBe(false);

    // Bob disconnects -> lastSeen updated & presence:update emitted
    const aliceSeesBobOffline = waitForEvent(aliceSocket, 'presence:update');
    bobSocket.disconnect();
    const offlineEvt = await aliceSeesBobOffline;
    expect(offlineEvt.userId).toBe(bob.id);
    expect(offlineEvt.isOnline).toBe(false);
    expect(offlineEvt.lastSeen).toBeTruthy();

    const storedBob = memDb.users.find((u) => u.id === bob.id)!;
    expect(storedBob.isOnline).toBe(false);
    expect(storedBob.lastSeen).toBeInstanceOf(Date);
  });

  it('throttles burst messages over 30 messages / 10 seconds per socket user', async () => {
    const alice = await registerUser('ws_flood');
    const groupId = (
      await request(app)
        .post('/api/v1/groups')
        .set('Authorization', `Bearer ${alice.token}`)
        .send({ name: 'Throttle Room' })
        .expect(201)
    ).body.data.group.id as string;

    const socket = await connectSocket(port, alice.token);
    openClients.push(socket);

    for (let i = 0; i < 30; i += 1) {
      const ack = await new Promise<any>((resolve) => {
        socket.emit('message:send', { groupId, type: 'TEXT', content: `msg ${i}` }, resolve);
      });
      expect(ack.ok).toBe(true);
    }

    const throttledAck = await new Promise<any>((resolve) => {
      socket.emit('message:send', { groupId, type: 'TEXT', content: 'msg 31' }, resolve);
    });
    expect(throttledAck.ok).toBe(false);
    expect(throttledAck.error.code).toBe('RATE_LIMIT_EXCEEDED');
  });
});
