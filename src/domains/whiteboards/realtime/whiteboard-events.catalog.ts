import type { WhiteboardEdge, WhiteboardNode } from '../services/whiteboard-document.schema.js';

export type WhiteboardPresenceUser = {
  userId: string;
  displayName: string;
  avatarUrl?: string | null;
  initials: string;
};

export type WhiteboardClientEvent =
  | { type: 'presence.join' }
  | { type: 'presence.leave' }
  | { type: 'element.create'; node: WhiteboardNode }
  | { type: 'element.update'; node: WhiteboardNode }
  | { type: 'element.delete'; id: string; kind: 'node' | 'edge' }
  | { type: 'edge.create'; edge: WhiteboardEdge }
  | { type: 'edge.update'; edge: WhiteboardEdge };

export type WhiteboardServerEvent =
  | { type: 'presence.snapshot'; users: WhiteboardPresenceUser[] }
  | { type: 'presence.join'; user: WhiteboardPresenceUser }
  | { type: 'presence.leave'; userId: string }
  | WhiteboardClientEvent
  | { type: 'error'; message: string };

export const WHITEBOARD_MUTATION_EVENT_TYPES = new Set([
  'element.create',
  'element.update',
  'element.delete',
  'edge.create',
  'edge.update',
]);
