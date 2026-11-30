import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { env } from '../config/env';
import { query } from '../db/pool';
import { verifyToken, type AuthUser } from '../middleware/auth';
import { logger } from '../utils/logger';

/**
 * Real-time channel (WebSockets via Socket.IO).
 *
 * REST is used to load data; this socket pushes every change to the
 * screens that are already open, so nobody has to refresh.
 *
 * Rooms:
 *   "control-room"  - commanders and admins (see everything)
 *   "user:<id>"     - one specific user (used for responder notifications)
 */
export type ServerEvent =
  | 'incident:updated'
  | 'resource:updated'
  | 'decision:updated'
  | 'feed:status'
  | 'crawler:status'
  | 'batch:status'
  | 'report:updated'
  | 'unit:moved'
  | 'notification'
  | 'task:assigned'
  | 'task:updated';

let io: Server | null = null;

export function initRealtime(httpServer: HttpServer) {
  io = new Server(httpServer, { cors: { origin: env.CLIENT_ORIGIN } });

  // Only logged-in users may connect: the client sends its JWT on connect.
  // As for REST, the account is read fresh, so a switched-off account or an
  // old role inside the token cannot be used.
  io.use(async (socket, next) => {
    const tokenUser = verifyToken(socket.handshake.auth?.token);
    if (!tokenUser) return next(new Error('unauthorized'));
    try {
      const [account] = await query<AuthUser & { active: boolean }>(
        `SELECT id, name, role, resource_id AS "resourceId", active FROM users WHERE id = $1`,
        [tokenUser.id],
      );
      if (!account?.active) return next(new Error('unauthorized'));
      socket.data.user = { id: account.id, name: account.name, role: account.role, resourceId: account.resourceId };
      next();
    } catch (error) {
      next(error as Error);
    }
  });

  io.on('connection', (socket) => {
    const user = socket.data.user;
    socket.join(`user:${user.id}`);
    if (user.role === 'commander' || user.role === 'admin') socket.join('control-room');
    logger.info(`Live connection opened by ${user.name} (${user.role})`);
  });
}

/** Push an update to every commander/admin screen. */
export function broadcast(event: ServerEvent, payload: unknown) {
  io?.to('control-room').emit(event, payload);
}

/** Push an update to one user only. */
export function sendToUser(userId: number, event: ServerEvent, payload: unknown) {
  io?.to(`user:${userId}`).emit(event, payload);
}

/**
 * Closes every live connection of one user, e.g. after an admin switched the
 * account off or changed its role. An open screen reconnects by itself and
 * is then checked again (and refused, or joins the rooms of the new role).
 */
export function disconnectUser(userId: number) {
  io?.in(`user:${userId}`).disconnectSockets(true);
}
