import {
  WHITEBOARD_MAX_DOCUMENT_BYTES,
} from '../whiteboard.constants.js';

export type WhiteboardViewport = {
  x: number;
  y: number;
  zoom: number;
};

export type WhiteboardNode = {
  id: string;
  type: 'sticky' | 'text' | 'rect' | 'circle' | 'image';
  x: number;
  y: number;
  width: number;
  height: number;
  content?: string;
  color?: string;
  borderColor?: string;
  textColor?: string;
  fontSize?: number;
  textAlign?: 'left' | 'center' | 'right';
  locked?: boolean;
  fileId?: string;
};

export type WhiteboardAnchorSide = 'north' | 'east' | 'south' | 'west';

export type WhiteboardEdge = {
  id: string;
  fromId: string;
  toId: string;
  borderColor?: string;
  fromAnchor?: WhiteboardAnchorSide;
  toAnchor?: WhiteboardAnchorSide;
};

export type WhiteboardDocumentV1 = {
  schemaVersion: 1;
  viewport?: WhiteboardViewport;
  nodes: WhiteboardNode[];
  edges: WhiteboardEdge[];
};

export class WhiteboardDocumentValidationError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'WhiteboardDocumentValidationError';
    this.statusCode = statusCode;
  }
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function validateViewport(raw: unknown): WhiteboardViewport | undefined {
  if (raw == null) return undefined;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new WhiteboardDocumentValidationError('viewport must be an object');
  }
  const v = raw as Record<string, unknown>;
  if (!isFiniteNumber(v.x) || !isFiniteNumber(v.y) || !isFiniteNumber(v.zoom)) {
    throw new WhiteboardDocumentValidationError('viewport requires numeric x, y, zoom');
  }
  if (v.zoom <= 0 || v.zoom > 10) {
    throw new WhiteboardDocumentValidationError('viewport.zoom must be between 0 and 10');
  }
  return { x: v.x, y: v.y, zoom: v.zoom };
}

function validateNode(raw: unknown, index: number): WhiteboardNode {
  if (typeof raw !== 'object' || raw == null || Array.isArray(raw)) {
    throw new WhiteboardDocumentValidationError(`nodes[${index}] must be an object`);
  }
  const n = raw as Record<string, unknown>;
  const type = n.type;
  if (type !== 'sticky' && type !== 'text' && type !== 'rect' && type !== 'circle' && type !== 'image') {
    throw new WhiteboardDocumentValidationError(`nodes[${index}].type is invalid`);
  }
  if (typeof n.id !== 'string' || !n.id.trim()) {
    throw new WhiteboardDocumentValidationError(`nodes[${index}].id is required`);
  }
  for (const key of ['x', 'y', 'width', 'height'] as const) {
    if (!isFiniteNumber(n[key])) {
      throw new WhiteboardDocumentValidationError(`nodes[${index}].${key} must be a number`);
    }
  }
  const node: WhiteboardNode = {
    id: n.id as string,
    type,
    x: n.x as number,
    y: n.y as number,
    width: n.width as number,
    height: n.height as number,
  };
  if (typeof n.content === 'string') node.content = n.content;
  if (typeof n.color === 'string') node.color = n.color;
  if (typeof n.borderColor === 'string') node.borderColor = n.borderColor;
  if (typeof n.textColor === 'string') node.textColor = n.textColor;
  if (isFiniteNumber(n.fontSize)) node.fontSize = n.fontSize;
  if (n.textAlign === 'left' || n.textAlign === 'center' || n.textAlign === 'right') {
    node.textAlign = n.textAlign;
  }
  if (typeof n.locked === 'boolean') node.locked = n.locked;
  if (typeof n.fileId === 'string') node.fileId = n.fileId;
  return node;
}

function validateEdge(raw: unknown, index: number): WhiteboardEdge {
  if (typeof raw !== 'object' || raw == null || Array.isArray(raw)) {
    throw new WhiteboardDocumentValidationError(`edges[${index}] must be an object`);
  }
  const e = raw as Record<string, unknown>;
  if (typeof e.id !== 'string' || !e.id.trim()) {
    throw new WhiteboardDocumentValidationError(`edges[${index}].id is required`);
  }
  if (typeof e.fromId !== 'string' || !e.fromId.trim()) {
    throw new WhiteboardDocumentValidationError(`edges[${index}].fromId is required`);
  }
  if (typeof e.toId !== 'string' || !e.toId.trim()) {
    throw new WhiteboardDocumentValidationError(`edges[${index}].toId is required`);
  }
  const edge: WhiteboardEdge = { id: e.id, fromId: e.fromId, toId: e.toId };
  if (typeof e.borderColor === 'string') edge.borderColor = e.borderColor;
  const anchorSides: WhiteboardAnchorSide[] = ['north', 'east', 'south', 'west'];
  if (anchorSides.includes(e.fromAnchor as WhiteboardAnchorSide)) {
    edge.fromAnchor = e.fromAnchor as WhiteboardAnchorSide;
  }
  if (anchorSides.includes(e.toAnchor as WhiteboardAnchorSide)) {
    edge.toAnchor = e.toAnchor as WhiteboardAnchorSide;
  }
  return edge;
}

export function createEmptyWhiteboardDocument(): WhiteboardDocumentV1 {
  return {
    schemaVersion: 1,
    viewport: { x: 0, y: 0, zoom: 1 },
    nodes: [],
    edges: [],
  };
}

export function parseWhiteboardDocument(raw: unknown): WhiteboardDocumentV1 {
  if (typeof raw !== 'object' || raw == null || Array.isArray(raw)) {
    throw new WhiteboardDocumentValidationError('documentJson must be an object');
  }
  const doc = raw as Record<string, unknown>;
  if (doc.schemaVersion !== 1) {
    throw new WhiteboardDocumentValidationError('documentJson.schemaVersion must be 1');
  }
  if (!Array.isArray(doc.nodes)) {
    throw new WhiteboardDocumentValidationError('documentJson.nodes must be an array');
  }
  if (!Array.isArray(doc.edges)) {
    throw new WhiteboardDocumentValidationError('documentJson.edges must be an array');
  }

  const bytes = Buffer.byteLength(JSON.stringify(raw), 'utf8');
  if (bytes > WHITEBOARD_MAX_DOCUMENT_BYTES) {
    throw new WhiteboardDocumentValidationError('documentJson exceeds 5 MiB limit', 413);
  }

  const viewport = validateViewport(doc.viewport);
  const nodes = doc.nodes.map((n, i) => validateNode(n, i));
  const edges = doc.edges.map((e, i) => validateEdge(e, i));

  const nodeIds = new Set(nodes.map((n) => n.id));
  for (const edge of edges) {
    if (!nodeIds.has(edge.fromId) || !nodeIds.has(edge.toId)) {
      throw new WhiteboardDocumentValidationError('edge references unknown node id');
    }
  }

  return {
    schemaVersion: 1,
    ...(viewport ? { viewport } : {}),
    nodes,
    edges,
  };
}

export function countDocumentElements(doc: WhiteboardDocumentV1 | unknown): number {
  try {
    const parsed = typeof doc === 'object' && doc != null && (doc as WhiteboardDocumentV1).schemaVersion === 1
      ? (doc as WhiteboardDocumentV1)
      : parseWhiteboardDocument(doc);
    return parsed.nodes.length;
  } catch {
    return 0;
  }
}
