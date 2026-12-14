import crypto from 'node:crypto';
import { Prisma, type GroupRole, type MessageType } from '@prisma/client';

export interface MemUser {
  id: string;
  email: string;
  googleSub: string | null;
  emailVerified: boolean;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  isOnline: boolean;
  lastSeen: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface MemGroup {
  id: string;
  name: string;
  description: string | null;
  avatarUrl: string | null;
  createdById: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface MemGroupMember {
  id: string;
  groupId: string;
  userId: string;
  role: GroupRole;
  joinedAt: Date;
}

export interface MemMessage {
  id: string;
  groupId: string;
  senderId: string;
  type: MessageType;
  content: string | null;
  mediaUrl: string | null;
  mediaMimeType: string | null;
  mediaSizeBytes: number | null;
  thumbnailUrl: string | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export interface MemRefreshToken {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  createdAt: Date;
}

export interface MemS3Object {
  key: string;
  contentType: string;
  contentLength: number;
}

export class InMemoryDatabase {
  users: MemUser[] = [];
  groups: MemGroup[] = [];
  groupMembers: MemGroupMember[] = [];
  messages: MemMessage[] = [];
  refreshTokens: MemRefreshToken[] = [];
  s3Objects = new Map<string, MemS3Object>();
  redisStrings = new Map<string, { value: string; expiresAt?: number }>();
  redisSets = new Map<string, Set<string>>();
  redisRateLimits = new Map<string, { count: number; expiresAt: number }>();
  sentOtps: Array<{ email: string; code: string }> = [];
  googleIdTokens = new Map<string, Record<string, any>>();
  private timeTick = 0;

  reset() {
    this.users = [];
    this.groups = [];
    this.groupMembers = [];
    this.messages = [];
    this.refreshTokens = [];
    this.s3Objects.clear();
    this.redisStrings.clear();
    this.redisSets.clear();
    this.redisRateLimits.clear();
    this.sentOtps = [];
    this.googleIdTokens.clear();
    this.timeTick = 0;
  }

  private nextTimestamp(): Date {
    this.timeTick += 1;
    return new Date(Date.now() + this.timeTick);
  }

  private pickSelect<T extends Record<string, any>>(row: T, select?: Record<string, any>): any {
    if (!select) return { ...row };
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(select)) {
      if (v === true) {
        out[k] = row[k];
      }
    }
    return out;
  }

  private matchesFilter(row: Record<string, any>, where?: Record<string, any>): boolean {
    if (!where) return true;

    for (const [key, cond] of Object.entries(where)) {
      if (cond === undefined) continue;

      if (key === 'OR' && Array.isArray(cond)) {
        if (!cond.some((sub) => this.matchesFilter(row, sub))) return false;
        continue;
      }

      if (key === 'AND' && Array.isArray(cond)) {
        if (!cond.every((sub) => this.matchesFilter(row, sub))) return false;
        continue;
      }

      const val = row[key];

      if (cond === null) {
        if (val !== null) return false;
        continue;
      }

      if (typeof cond === 'object' && !(cond instanceof Date)) {
        if ('not' in cond && val === cond.not) return false;
        if ('in' in cond && Array.isArray(cond.in) && !cond.in.includes(val)) return false;
        if ('lt' in cond) {
          const cmp = cond.lt instanceof Date ? val.getTime() < cond.lt.getTime() : val < cond.lt;
          if (!cmp) return false;
        }
        if ('contains' in cond) {
          const needle = String(cond.contains);
          const hay = String(val ?? '');
          const insensitive = cond.mode === 'insensitive';
          if (insensitive) {
            if (!hay.toLowerCase().includes(needle.toLowerCase())) return false;
          } else if (!hay.includes(needle)) {
            return false;
          }
        }
        continue;
      }

      if (cond instanceof Date) {
        if (!(val instanceof Date) || val.getTime() !== cond.getTime()) return false;
        continue;
      }

      if (val !== cond) return false;
    }

    return true;
  }

  private applyOrderBy<T extends Record<string, any>>(
    rows: T[],
    orderBy?: Record<string, 'asc' | 'desc'> | Array<Record<string, 'asc' | 'desc'>>,
  ): T[] {
    if (!orderBy) return [...rows];
    const specs = Array.isArray(orderBy) ? orderBy : [orderBy];
    return [...rows].sort((a, b) => {
      for (const spec of specs) {
        for (const [field, dir] of Object.entries(spec)) {
          const av = a[field];
          const bv = b[field];
          const aComp = av instanceof Date ? av.getTime() : av;
          const bComp = bv instanceof Date ? bv.getTime() : bv;
          if (aComp < bComp) return dir === 'asc' ? -1 : 1;
          if (aComp > bComp) return dir === 'asc' ? 1 : -1;
        }
      }
      return 0;
    });
  }

  createPrismaMock() {
    const db = this;

    const assertUniqueUserFields = (
      candidate: { email?: string; username?: string; googleSub?: string | null },
      excludeUserId?: string,
    ) => {
      for (const existing of db.users) {
        if (excludeUserId && existing.id === excludeUserId) continue;
        if (candidate.email !== undefined && existing.email === candidate.email) {
          throw new Prisma.PrismaClientKnownRequestError(
            'Unique constraint failed on the fields: (`email`)',
            { code: 'P2002', clientVersion: '6.19.3', meta: { target: ['email'] } },
          );
        }
        if (candidate.username !== undefined && existing.username === candidate.username) {
          throw new Prisma.PrismaClientKnownRequestError(
            'Unique constraint failed on the fields: (`username`)',
            { code: 'P2002', clientVersion: '6.19.3', meta: { target: ['username'] } },
          );
        }
        if (
          candidate.googleSub !== undefined &&
          candidate.googleSub !== null &&
          existing.googleSub === candidate.googleSub
        ) {
          throw new Prisma.PrismaClientKnownRequestError(
            'Unique constraint failed on the fields: (`google_sub`)',
            { code: 'P2002', clientVersion: '6.19.3', meta: { target: ['google_sub'] } },
          );
        }
      }
    };

    const buildTx = (): any => ({
      user: {
        findUnique: async ({ where, select }: any) => {
          const found = db.users.find((u) => db.matchesFilter(u, where));
          return found ? db.pickSelect(found, select) : null;
        },
        findFirst: async ({ where, select }: any) => {
          const found = db.users.find((u) => db.matchesFilter(u, where));
          return found ? db.pickSelect(found, select) : null;
        },
        findMany: async ({ where, orderBy, take, cursor, skip, select }: any) => {
          let rows = db.users.filter((u) => db.matchesFilter(u, where));
          rows = db.applyOrderBy(rows, orderBy);
          if (cursor?.id) {
            const idx = rows.findIndex((r) => r.id === cursor.id);
            if (idx >= 0) {
              rows = rows.slice(idx + (skip ?? 0));
            }
          } else if (skip) {
            rows = rows.slice(skip);
          }
          if (typeof take === 'number') {
            rows = rows.slice(0, take);
          }
          return rows.map((r) => db.pickSelect(r, select));
        },
        create: async ({ data, select }: any) => {
          assertUniqueUserFields(data);
          const now = db.nextTimestamp();
          const row: MemUser = {
            id: crypto.randomUUID(),
            email: data.email,
            googleSub: data.googleSub ?? null,
            emailVerified: data.emailVerified ?? false,
            username: data.username,
            displayName: data.displayName,
            avatarUrl: data.avatarUrl ?? null,
            isOnline: data.isOnline ?? false,
            lastSeen: data.lastSeen ?? null,
            createdAt: now,
            updatedAt: now,
          };
          db.users.push(row);
          return db.pickSelect(row, select);
        },
        update: async ({ where, data, select }: any) => {
          const found = db.users.find((u) => db.matchesFilter(u, where));
          if (!found) throw new Error('User not found');
          assertUniqueUserFields(data, found.id);
          Object.assign(found, data, { updatedAt: db.nextTimestamp() });
          return db.pickSelect(found, select);
        },
      },

      group: {
        findUnique: async ({ where, include, select }: any) => {
          const found = db.groups.find((g) => db.matchesFilter(g, where));
          if (!found) return null;
          if (select) return db.pickSelect(found, select);
          const out: any = { ...found };
          if (include?.members) {
            let members = db.groupMembers.filter((m) => m.groupId === found.id);
            if (include.members.orderBy) {
              members = db.applyOrderBy(members, include.members.orderBy);
            }
            out.members = members.map((m) => ({
              ...m,
              ...(include.members.include?.user
                ? {
                    user: db.pickSelect(
                      db.users.find((u) => u.id === m.userId)!,
                      include.members.include.user.select,
                    ),
                  }
                : {}),
            }));
          }
          return out;
        },
        findMany: async ({ where, include }: any) => {
          const memberFilter = where?.members?.some?.userId;
          const rows = db.groups.filter((g) => {
            if (memberFilter) {
              return db.groupMembers.some(
                (m) => m.groupId === g.id && m.userId === memberFilter,
              );
            }
            return db.matchesFilter(g, where);
          });

          return rows.map((g) => {
            const out: any = { ...g };
            if (include?.members) {
              let members = db.groupMembers.filter((m) => m.groupId === g.id);
              if (include.members.where) {
                members = members.filter((m) => db.matchesFilter(m, include.members.where));
              }
              out.members = members.map((m) => db.pickSelect(m, include.members.select));
            }
            if (include?._count?.select?.members) {
              out._count = {
                members: db.groupMembers.filter((m) => m.groupId === g.id).length,
              };
            }
            if (include?.messages) {
              let msgs = db.messages.filter(
                (m) => m.groupId === g.id && db.matchesFilter(m, include.messages.where),
              );
              msgs = db.applyOrderBy(msgs, include.messages.orderBy);
              if (typeof include.messages.take === 'number') {
                msgs = msgs.slice(0, include.messages.take);
              }
              out.messages = msgs.map((m) => ({
                ...m,
                ...(include.messages.include?.sender
                  ? {
                      sender: db.pickSelect(
                        db.users.find((u) => u.id === m.senderId)!,
                        include.messages.include.sender.select,
                      ),
                    }
                  : {}),
              }));
            }
            return out;
          });
        },
        create: async ({ data, include }: any) => {
          const now = db.nextTimestamp();
          const group: MemGroup = {
            id: crypto.randomUUID(),
            name: data.name,
            description: data.description ?? null,
            avatarUrl: data.avatarUrl ?? null,
            createdById: data.createdById,
            createdAt: now,
            updatedAt: now,
          };
          db.groups.push(group);

          const memberCreateList: Array<{ userId: string; role: GroupRole }> =
            data.members?.create ?? [];
          for (const item of memberCreateList) {
            db.groupMembers.push({
              id: crypto.randomUUID(),
              groupId: group.id,
              userId: item.userId,
              role: item.role ?? 'MEMBER',
              joinedAt: db.nextTimestamp(),
            });
          }

          const out: any = { ...group };
          if (include?.members) {
            const members = db.groupMembers.filter((m) => m.groupId === group.id);
            out.members = members.map((m) => ({
              ...m,
              ...(include.members.include?.user
                ? {
                    user: db.pickSelect(
                      db.users.find((u) => u.id === m.userId)!,
                      include.members.include.user.select,
                    ),
                  }
                : {}),
            }));
          }
          return out;
        },
      },

      groupMember: {
        findUnique: async ({ where, include, select }: any) => {
          const key = where.groupId_userId;
          const found = key
            ? db.groupMembers.find(
                (m) => m.groupId === key.groupId && m.userId === key.userId,
              )
            : db.groupMembers.find((m) => db.matchesFilter(m, where));
          if (!found) return null;
          if (select) return db.pickSelect(found, select);
          const out: any = { ...found };
          if (include?.user) {
            out.user = db.pickSelect(
              db.users.find((u) => u.id === found.userId)!,
              include.user.select,
            );
          }
          return out;
        },
        findMany: async ({ where, include, select }: any) => {
          const rows = db.groupMembers.filter((m) => db.matchesFilter(m, where));
          return rows.map((m) => {
            if (select) return db.pickSelect(m, select);
            const out: any = { ...m };
            if (include?.user) {
              out.user = db.pickSelect(
                db.users.find((u) => u.id === m.userId)!,
                include.user.select,
              );
            }
            return out;
          });
        },
        count: async ({ where }: any) => {
          return db.groupMembers.filter((m) => db.matchesFilter(m, where)).length;
        },
        createMany: async ({ data, skipDuplicates }: any) => {
          let count = 0;
          for (const item of data) {
            const exists = db.groupMembers.some(
              (m) => m.groupId === item.groupId && m.userId === item.userId,
            );
            if (exists && skipDuplicates) continue;
            db.groupMembers.push({
              id: crypto.randomUUID(),
              groupId: item.groupId,
              userId: item.userId,
              role: item.role ?? 'MEMBER',
              joinedAt: db.nextTimestamp(),
            });
            count += 1;
          }
          return { count };
        },
        update: async ({ where, data, include }: any) => {
          const key = where.groupId_userId;
          const found = db.groupMembers.find(
            (m) => m.groupId === key.groupId && m.userId === key.userId,
          );
          if (!found) throw new Error('GroupMember not found');
          Object.assign(found, data);
          const out: any = { ...found };
          if (include?.user) {
            out.user = db.pickSelect(
              db.users.find((u) => u.id === found.userId)!,
              include.user.select,
            );
          }
          return out;
        },
        delete: async ({ where }: any) => {
          const key = where.groupId_userId;
          const idx = db.groupMembers.findIndex(
            (m) => m.groupId === key.groupId && m.userId === key.userId,
          );
          if (idx === -1) throw new Error('GroupMember not found');
          const [removed] = db.groupMembers.splice(idx, 1);
          return removed;
        },
      },

      message: {
        findFirst: async ({ where, select }: any) => {
          const found = db.messages.find((m) => db.matchesFilter(m, where));
          return found ? db.pickSelect(found, select) : null;
        },
        findMany: async ({ where, orderBy, take, include }: any) => {
          let rows = db.messages.filter((m) => db.matchesFilter(m, where));
          rows = db.applyOrderBy(rows, orderBy);
          if (typeof take === 'number') {
            rows = rows.slice(0, take);
          }
          return rows.map((m) => ({
            ...m,
            ...(include?.sender
              ? {
                  sender: db.pickSelect(
                    db.users.find((u) => u.id === m.senderId)!,
                    include.sender.select,
                  ),
                }
              : {}),
          }));
        },
        create: async ({ data, include }: any) => {
          const now = db.nextTimestamp();
          const msg: MemMessage = {
            id: crypto.randomUUID(),
            groupId: data.groupId,
            senderId: data.senderId,
            type: data.type ?? 'TEXT',
            content: data.content ?? null,
            mediaUrl: data.mediaUrl ?? null,
            mediaMimeType: data.mediaMimeType ?? null,
            mediaSizeBytes: data.mediaSizeBytes ?? null,
            thumbnailUrl: data.thumbnailUrl ?? null,
            createdAt: now,
            updatedAt: now,
            deletedAt: null,
          };
          db.messages.push(msg);
          return {
            ...msg,
            ...(include?.sender
              ? {
                  sender: db.pickSelect(
                    db.users.find((u) => u.id === msg.senderId)!,
                    include.sender.select,
                  ),
                }
              : {}),
          };
        },
        update: async ({ where, data }: any) => {
          const found = db.messages.find((m) => db.matchesFilter(m, where));
          if (!found) throw new Error('Message not found');
          Object.assign(found, data, { updatedAt: db.nextTimestamp() });
          return { ...found };
        },
      },

      refreshToken: {
        findUnique: async ({ where, include }: any) => {
          const found = db.refreshTokens.find((t) => db.matchesFilter(t, where));
          if (!found) return null;
          const out: any = { ...found };
          if (include?.user) {
            out.user = db.pickSelect(
              db.users.find((u) => u.id === found.userId)!,
              include.user.select,
            );
          }
          return out;
        },
        create: async ({ data }: any) => {
          const row: MemRefreshToken = {
            id: crypto.randomUUID(),
            userId: data.userId,
            tokenHash: data.tokenHash,
            expiresAt: data.expiresAt,
            revokedAt: data.revokedAt ?? null,
            createdAt: db.nextTimestamp(),
          };
          db.refreshTokens.push(row);
          return { ...row };
        },
        updateMany: async ({ where, data }: any) => {
          let count = 0;
          for (const t of db.refreshTokens) {
            if (db.matchesFilter(t, where)) {
              Object.assign(t, data);
              count += 1;
            }
          }
          return { count };
        },
      },

      $connect: async () => undefined,
      $disconnect: async () => undefined,
      $queryRaw: async () => [{ '?column?': 1 }],
      $on: () => undefined,
      $transaction: async (fn: (tx: any) => Promise<any>) => fn(buildTx()),
    });

    return buildTx();
  }

  createRedisMock() {
    const db = this;
    const client: any = {
      status: 'ready',
      connect: async () => undefined,
      quit: async () => 'OK',
      disconnect: () => undefined,
      ping: async () => 'PONG',
      defineCommand: (name: string) => {
        if (name === 'rlflxIncr') {
          client.rlflxIncr = async (args: string[]) => {
            const [key, pointsStr, secDurationStr] = args;
            const points = Number(pointsStr ?? 1);
            const ttlMs = Number(secDurationStr ?? 60) * 1000;
            const now = Date.now();
            const existing = db.redisRateLimits.get(key!);
            if (!existing || existing.expiresAt <= now) {
              db.redisRateLimits.set(key!, { count: points, expiresAt: now + ttlMs });
              return [points, ttlMs];
            }
            existing.count += points;
            return [existing.count, Math.max(1, existing.expiresAt - now)];
          };
        }
      },
      set: async (key: string, val: string, mode?: string, ttlSeconds?: number) => {
        const expiresAt =
          mode === 'EX' && typeof ttlSeconds === 'number'
            ? Date.now() + ttlSeconds * 1000
            : undefined;
        db.redisStrings.set(key, { value: val, expiresAt });
        return 'OK';
      },
      get: async (key: string) => {
        const entry = db.redisStrings.get(key);
        if (!entry) return null;
        if (entry.expiresAt !== undefined && entry.expiresAt <= Date.now()) {
          db.redisStrings.delete(key);
          return null;
        }
        return entry.value;
      },
      mget: async (...keys: string[]) =>
        keys.map((k) => {
          const entry = db.redisStrings.get(k);
          if (!entry) return null;
          if (entry.expiresAt !== undefined && entry.expiresAt <= Date.now()) {
            db.redisStrings.delete(k);
            return null;
          }
          return entry.value;
        }),
      del: async (...keys: string[]) => {
        let deleted = 0;
        for (const k of keys) {
          if (db.redisStrings.delete(k)) deleted += 1;
          if (db.redisSets.delete(k)) deleted += 1;
        }
        return deleted;
      },
      sadd: async (key: string, val: string) => {
        const set = db.redisSets.get(key) ?? new Set<string>();
        const prev = set.size;
        set.add(val);
        db.redisSets.set(key, set);
        return set.size - prev;
      },
      srem: async (key: string, val: string) => {
        const set = db.redisSets.get(key);
        if (!set) return 0;
        return set.delete(val) ? 1 : 0;
      },
      scard: async (key: string) => db.redisSets.get(key)?.size ?? 0,
      multi: () => {
        const ops: Array<() => unknown> = [];
        const chain: any = {
          sadd(key: string, val: string) {
            ops.push(() => {
              const set = db.redisSets.get(key) ?? new Set<string>();
              const prev = set.size;
              set.add(val);
              db.redisSets.set(key, set);
              return set.size - prev;
            });
            return chain;
          },
          expire() {
            ops.push(() => 1);
            return chain;
          },
          scard(key: string) {
            ops.push(() => db.redisSets.get(key)?.size ?? 0);
            return chain;
          },
          set(key: string, val: string, mode?: string, ttlSeconds?: number) {
            ops.push(() => {
              const expiresAt =
                mode === 'EX' && typeof ttlSeconds === 'number'
                  ? Date.now() + ttlSeconds * 1000
                  : undefined;
              db.redisStrings.set(key, { value: val, expiresAt });
              return 'OK';
            });
            return chain;
          },
          exec: async () => ops.map((fn) => [null, fn()]),
        };
        return chain;
      },
    };
    return client;
  }
}
