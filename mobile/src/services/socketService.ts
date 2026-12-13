import { io, type Socket } from 'socket.io-client';
import { getServerUrl } from '../config/serverConfig';
import type { MessageDto } from '../types/api';

export interface SocketAck<T = unknown> {
  ok: boolean;
  data?: T;
  error?: {
    code: string;
    message: string;
  };
}

class SocketService {
  private socket: Socket | null = null;
  private currentToken: string | null = null;

  async connect(token: string): Promise<Socket> {
    const serverUrl = await getServerUrl();

    if (this.socket && this.currentToken === token) {
      if (!this.socket.connected) {
        this.socket.connect();
      }
      return this.socket;
    }

    this.disconnect();
    this.currentToken = token;

    const socket = io(serverUrl, {
      transports: ['websocket', 'polling'],
      auth: { token },
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 8000,
    });

    this.socket = socket;
    return socket;
  }

  getSocket(): Socket | null {
    return this.socket;
  }

  disconnect(): void {
    if (this.socket) {
      this.socket.removeAllListeners();
      this.socket.disconnect();
      this.socket = null;
    }
    this.currentToken = null;
  }

  emitTypingStart(groupId: string): void {
    this.socket?.emit('typing:start', { groupId });
  }

  emitTypingStop(groupId: string): void {
    this.socket?.emit('typing:stop', { groupId });
  }

  sendMessage(payload: {
    groupId: string;
    type: 'TEXT' | 'IMAGE' | 'VIDEO';
    content?: string;
    mediaKey?: string;
    clientNonce?: string;
  }): Promise<{ id: string; createdAt: string; message: MessageDto }> {
    return new Promise((resolve, reject) => {
      if (!this.socket || !this.socket.connected) {
        reject(new Error('Realtime socket is disconnected'));
        return;
      }

      this.socket.timeout(10000).emit(
        'message:send',
        payload,
        (
          timeoutErr: Error | null,
          ack: SocketAck<{ id: string; createdAt: string; message: MessageDto }>,
        ) => {
          if (timeoutErr) {
            reject(new Error('Message send timed out'));
            return;
          }
          if (!ack?.ok || !ack.data) {
            reject(new Error(ack?.error?.message ?? 'Failed to send message'));
            return;
          }
          resolve(ack.data);
        },
      );
    });
  }

  deleteMessage(groupId: string, messageId: string): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.socket || !this.socket.connected) {
        reject(new Error('Realtime socket is disconnected'));
        return;
      }

      this.socket.timeout(10000).emit(
        'message:delete',
        { groupId, messageId },
        (timeoutErr: Error | null, ack: SocketAck) => {
          if (timeoutErr) {
            reject(new Error('Delete message timed out'));
            return;
          }
          if (!ack?.ok) {
            reject(new Error(ack?.error?.message ?? 'Failed to delete message'));
            return;
          }
          resolve();
        },
      );
    });
  }
}

export const socketService = new SocketService();
