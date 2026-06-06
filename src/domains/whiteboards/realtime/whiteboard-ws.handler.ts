import { createServer, type IncomingMessage, type Server } from 'http';
import jwt from 'jsonwebtoken';
import { WebSocketServer, type WebSocket } from 'ws';
import prisma from '../../../platform/persistence/prisma.js';
import { can } from '../../../platform/authz/workspace-authz.service.js';
import { assertUserMayAuthenticate, loadUserForAuth } from '../../../platform/auth/authenticated-user.js';
import type { WhiteboardClientEvent } from './whiteboard-events.catalog.js';
import { WHITEBOARD_MUTATION_EVENT_TYPES } from './whiteboard-events.catalog.js';
import {
  broadcastToRoom,
  joinRoom,
  leaveRoom,
} from './whiteboard-room.manager.js';

const WS_PATH_RE =
  /^\/api\/workspaces\/([^/]+)\/whiteboards\/([^/]+)\/live$/;

function parseToken(req: IncomingMessage): string | null {
  const url = new URL(req.url || '/', 'http://localhost');
  const q = url.searchParams.get('token');
  if (q) return q;
  const auth = req.headers.authorization;
  if (auth?.startsWith('Bearer ')) return auth.slice(7);
  return null;
}

function userInitials(fullName: string | null, email: string | null): string {
  const name = fullName?.trim();
  if (name) {
    const parts = name.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    return name.slice(0, 2).toUpperCase();
  }
  return (email || '??').slice(0, 2).toUpperCase();
}

async function authenticateWs(req: IncomingMessage): Promise<{ userId: string; globalRole?: string } | null> {
  const token = parseToken(req);
  if (!token) return null;
  try {
    const secret = process.env.JWT_SECRET || 'dev-secret';
    const decoded = jwt.verify(token, secret) as { userId?: string };
    if (!decoded.userId) return null;
    const user = await loadUserForAuth(decoded.userId);
    if (!user) return null;
    const gate = assertUserMayAuthenticate(user.lifecycleStatus);
    if (!gate.ok) return null;
    return { userId: user.id, globalRole: user.globalRole };
  } catch {
    return null;
  }
}

function parseClientEvent(raw: string): WhiteboardClientEvent | null {
  try {
    const data = JSON.parse(raw) as WhiteboardClientEvent;
    if (!data || typeof data !== 'object' || !('type' in data)) return null;
    return data;
  } catch {
    return null;
  }
}

type Session = {
  workspaceId: string;
  whiteboardId: string;
  userId: string;
  canEdit: boolean;
};

export function attachWhiteboardWebSocket(server: Server): void {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url || '/', 'http://localhost');
    const match = url.pathname.match(WS_PATH_RE);
    if (!match) {
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', async (ws: WebSocket, req: IncomingMessage) => {
    const url = new URL(req.url || '/', 'http://localhost');
    const match = url.pathname.match(WS_PATH_RE);
    if (!match) {
      ws.close(1008, 'Invalid path');
      return;
    }

    const workspaceId = match[1];
    const whiteboardId = match[2];

    const auth = await authenticateWs(req);
    if (!auth) {
      ws.close(1008, 'Unauthorized');
      return;
    }

    const board = await prisma.whiteboard.findFirst({
      where: { id: whiteboardId, workspaceId, archivedAt: null },
      select: { id: true },
    });
    if (!board) {
      ws.close(1008, 'Whiteboard not found');
      return;
    }

    const canView = await can(auth.userId, auth.globalRole, workspaceId, 'VIEW_WHITEBOARD');
    if (!canView) {
      ws.close(1008, 'Forbidden');
      return;
    }

    const canEdit = await can(auth.userId, auth.globalRole, workspaceId, 'EDIT_WHITEBOARD');

    const userRow = await prisma.user.findUnique({
      where: { id: auth.userId },
      select: { id: true, fullName: true, email: true },
    });
    if (!userRow) {
      ws.close(1008, 'User not found');
      return;
    }

    const presenceUser = {
      userId: userRow.id,
      displayName: userRow.fullName?.trim() || userRow.email || 'User',
      initials: userInitials(userRow.fullName, userRow.email),
    };

    const session: Session = { workspaceId, whiteboardId, userId: auth.userId, canEdit };

    const snapshot = joinRoom({
      workspaceId,
      whiteboardId,
      socket: ws,
      user: presenceUser,
      canEdit,
    });

    ws.send(JSON.stringify({ type: 'presence.snapshot', users: snapshot }));
    broadcastToRoom({
      workspaceId,
      whiteboardId,
      event: { type: 'presence.join', user: presenceUser },
      exceptUserId: auth.userId,
    });

    ws.on('message', (buf) => {
      const event = parseClientEvent(buf.toString());
      if (!event) {
        ws.send(JSON.stringify({ type: 'error', message: 'Invalid event' }));
        return;
      }

      if (event.type === 'presence.leave') {
        return;
      }

      if (WHITEBOARD_MUTATION_EVENT_TYPES.has(event.type)) {
        if (!session.canEdit) {
          ws.send(JSON.stringify({ type: 'error', message: 'Edit permission required' }));
          return;
        }
        broadcastToRoom({
          workspaceId: session.workspaceId,
          whiteboardId: session.whiteboardId,
          event,
        });
        return;
      }
    });

    ws.on('close', () => {
      leaveRoom({ workspaceId, whiteboardId, userId: auth.userId });
      broadcastToRoom({
        workspaceId,
        whiteboardId,
        event: { type: 'presence.leave', userId: auth.userId },
      });
    });
  });
}

export function createHttpServerWithApp(app: import('express').Express): Server {
  return createServer(app);
}
