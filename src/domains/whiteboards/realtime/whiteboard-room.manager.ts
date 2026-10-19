import type { WebSocket } from 'ws';
import type { WhiteboardPresenceUser, WhiteboardServerEvent } from './whiteboard-events.catalog.js';

type RoomClient = {
  socket: WebSocket;
  user: WhiteboardPresenceUser;
  canEdit: boolean;
};

function roomKey(workspaceId: string, whiteboardId: string): string {
  return `${workspaceId}:${whiteboardId}`;
}

const rooms = new Map<string, Map<string, RoomClient>>();

export function joinRoom(params: {
  workspaceId: string;
  whiteboardId: string;
  socket: WebSocket;
  user: WhiteboardPresenceUser;
  canEdit: boolean;
}): WhiteboardPresenceUser[] {
  const key = roomKey(params.workspaceId, params.whiteboardId);
  let room = rooms.get(key);
  if (!room) {
    room = new Map();
    rooms.set(key, room);
  }
  room.set(params.user.userId, {
    socket: params.socket,
    user: params.user,
    canEdit: params.canEdit,
  });
  return [...room.values()].map((c) => c.user);
}

export function leaveRoom(params: {
  workspaceId: string;
  whiteboardId: string;
  userId: string;
}): void {
  const key = roomKey(params.workspaceId, params.whiteboardId);
  const room = rooms.get(key);
  if (!room) return;
  room.delete(params.userId);
  if (room.size === 0) rooms.delete(key);
}

export function broadcastToRoom(params: {
  workspaceId: string;
  whiteboardId: string;
  event: WhiteboardServerEvent;
  exceptUserId?: string;
}): void {
  const key = roomKey(params.workspaceId, params.whiteboardId);
  const room = rooms.get(key);
  if (!room) return;
  const payload = JSON.stringify(params.event);
  for (const [userId, client] of room) {
    if (params.exceptUserId && userId === params.exceptUserId) continue;
    if (client.socket.readyState === client.socket.OPEN) {
      client.socket.send(payload);
    }
  }
}

export function getRoomPresence(workspaceId: string, whiteboardId: string): WhiteboardPresenceUser[] {
  const room = rooms.get(roomKey(workspaceId, whiteboardId));
  if (!room) return [];
  return [...room.values()].map((c) => c.user);
}

export function canClientEdit(workspaceId: string, whiteboardId: string, userId: string): boolean {
  const room = rooms.get(roomKey(workspaceId, whiteboardId));
  return room?.get(userId)?.canEdit ?? false;
}
