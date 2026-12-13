import type { Server } from 'socket.io';

export const groupRoom = (groupId: string): string => `group:${groupId}`;
export const userRoom = (userId: string): string => `user:${userId}`;

let ioServer: Server | null = null;

export function setSocketServer(io: Server | null): void {
  ioServer = io;
}

export function getSocketServer(): Server | null {
  return ioServer;
}

export const realtimeEmitter = {
  emitNewMessage(groupId: string, message: unknown): void {
    if (!ioServer) return;
    ioServer.to(groupRoom(groupId)).emit('message:new', message);
  },

  emitMessageDeleted(
    groupId: string,
    payload: { groupId: string; messageId: string; deletedAt: string; deletedBy: string },
  ): void {
    if (!ioServer) return;
    ioServer.to(groupRoom(groupId)).emit('message:deleted', payload);
  },

  async joinUsersToGroupRoom(groupId: string, userIds: string[]): Promise<void> {
    if (!ioServer || userIds.length === 0) return;
    const targetRoom = groupRoom(groupId);
    await Promise.all(userIds.map((uid) => ioServer!.in(userRoom(uid)).socketsJoin(targetRoom)));
  },

  async leaveUserFromGroupRoom(groupId: string, userId: string): Promise<void> {
    if (!ioServer) return;
    await ioServer.in(userRoom(userId)).socketsLeave(groupRoom(groupId));
  },

  emitMemberAdded(groupId: string, payload: unknown): void {
    if (!ioServer) return;
    ioServer.to(groupRoom(groupId)).emit('group:member_added', payload);
  },

  emitMemberRemoved(groupId: string, payload: unknown): void {
    if (!ioServer) return;
    ioServer.to(groupRoom(groupId)).emit('group:member_removed', payload);
  },

  emitMemberRoleUpdated(groupId: string, payload: unknown): void {
    if (!ioServer) return;
    ioServer.to(groupRoom(groupId)).emit('group:member_role_updated', payload);
  },

  emitPresenceUpdate(
    groupIds: string[],
    payload: { userId: string; isOnline: boolean; lastSeen: string | null },
  ): void {
    if (!ioServer || groupIds.length === 0) return;
    ioServer.to(groupIds.map(groupRoom)).emit('presence:update', payload);
  },
};
