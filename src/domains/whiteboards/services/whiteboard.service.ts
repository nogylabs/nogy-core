import { whiteboardPath } from '../../../platform/routing/canonical-path.js';
import { Prisma } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { allocateRoutedIdentity } from '../../../platform/routing/route-code.js';
import type { WhiteboardActor } from '../whiteboard-authz.js';
import {
  WHITEBOARD_DEFAULT_PAGE_SIZE,
  WHITEBOARD_MAX_DESCRIPTION_LENGTH,
  WHITEBOARD_MAX_PAGE_SIZE,
  WHITEBOARD_MAX_TITLE_LENGTH,
} from '../whiteboard.constants.js';
import type { WhiteboardDetailDto, WhiteboardListItemDto, WhiteboardListResponseDto } from '../dto/whiteboard.dto.js';
import {
  countDocumentElements,
  createEmptyWhiteboardDocument,
  parseWhiteboardDocument,
  type WhiteboardDocumentV1,
  WhiteboardDocumentValidationError,
} from './whiteboard-document.schema.js';

export class WhiteboardVersionConflictError extends Error {
  constructor() {
    super('Whiteboard was modified by another user');
    this.name = 'WhiteboardVersionConflictError';
  }
}

export class WhiteboardValidationError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'WhiteboardValidationError';
    this.statusCode = statusCode;
  }
}

export class WhiteboardNotFoundError extends Error {
  constructor() {
    super('Whiteboard not found');
    this.name = 'WhiteboardNotFoundError';
  }
}

const userSelect = { id: true, email: true, fullName: true } as const;

function mapUserLite(u: { id: string; email: string | null; fullName: string | null } | null) {
  if (!u) return null;
  return { id: u.id, email: u.email, fullName: u.fullName };
}

function toListItem(row: {
  id: string;
  routeCode: string;
  workspace: { slug: string };
  workspaceId: string;
  title: string;
  description: string | null;
  documentJson: unknown;
  versionNumber: number;
  createdAt: Date;
  updatedAt: Date;
  createdBy: { id: string; email: string | null; fullName: string | null } | null;
  updatedBy: { id: string; email: string | null; fullName: string | null } | null;
  archivedAt?: Date | null;
}): WhiteboardListItemDto {
  return {
    id: row.id,
    canonicalPath: whiteboardPath(row.workspace.slug, row.title, row.routeCode),
    workspaceId: row.workspaceId,
    title: row.title,
    description: row.description,
    elementCount: countDocumentElements(row.documentJson),
    versionNumber: row.versionNumber,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    createdBy: mapUserLite(row.createdBy),
    updatedBy: mapUserLite(row.updatedBy),
    archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
  };
}

function validateTitle(title: string): string {
  const t = title.trim();
  if (!t) throw new WhiteboardValidationError('Title is required');
  if (t.length > WHITEBOARD_MAX_TITLE_LENGTH) {
    throw new WhiteboardValidationError(`Title must be at most ${WHITEBOARD_MAX_TITLE_LENGTH} characters`);
  }
  return t;
}

function validateDescription(description: string | null | undefined): string | null {
  if (description == null || description === '') return null;
  const d = description.trim();
  if (d.length > WHITEBOARD_MAX_DESCRIPTION_LENGTH) {
    throw new WhiteboardValidationError(`Description must be at most ${WHITEBOARD_MAX_DESCRIPTION_LENGTH} characters`);
  }
  return d;
}

const listSelect = {
  id: true,
  workspaceId: true,
  routeCode: true,
  workspace: { select: { slug: true } },
  title: true,
  description: true,
  documentJson: true,
  versionNumber: true,
  createdAt: true,
  updatedAt: true,
  createdBy: { select: userSelect },
  updatedBy: { select: userSelect },
  archivedAt: true,
} as const;

export async function listWhiteboards(args: {
  workspaceId: string;
  q?: string;
  page?: number;
  pageSize?: number;
}): Promise<WhiteboardListResponseDto> {
  const page = Math.max(1, args.page ?? 1);
  const pageSize = Math.min(WHITEBOARD_MAX_PAGE_SIZE, Math.max(1, args.pageSize ?? WHITEBOARD_DEFAULT_PAGE_SIZE));
  const skip = (page - 1) * pageSize;

  const where: Prisma.WhiteboardWhereInput = {
    workspaceId: args.workspaceId,
    archivedAt: null,
  };

  const q = args.q?.trim();
  if (q) {
    where.OR = [
      { title: { contains: q, mode: 'insensitive' } },
      { description: { contains: q, mode: 'insensitive' } },
    ];
  }

  const [total, rows] = await Promise.all([
    prisma.whiteboard.count({ where }),
    prisma.whiteboard.findMany({
      where,
      select: listSelect,
      orderBy: { updatedAt: 'desc' },
      skip,
      take: pageSize,
    }),
  ]);

  return {
    items: rows.map(toListItem),
    page,
    pageSize,
    total,
  };
}

export async function createWhiteboard(args: {
  workspaceId: string;
  actor: WhiteboardActor;
  title: string;
  description?: string | null;
  documentJson?: WhiteboardDocumentV1;
}): Promise<WhiteboardDetailDto> {
  const title = validateTitle(args.title);
  const description = validateDescription(args.description);
  const documentJson = args.documentJson ?? createEmptyWhiteboardDocument();

  const routed = await allocateRoutedIdentity(prisma.whiteboard);
  const row = await prisma.whiteboard.create({
    data: {
      id: routed.id,
      routeCode: routed.routeCode,
      workspaceId: args.workspaceId,
      title,
      description,
      documentJson: documentJson as unknown as Prisma.InputJsonValue,
      versionNumber: 1,
      createdById: args.actor.userId,
      updatedById: args.actor.userId,
    },
    select: {
      ...listSelect,
      documentJson: true,
    },
  });

  return {
    ...toListItem(row),
    documentJson: parseWhiteboardDocument(row.documentJson),
  };
}

export async function getWhiteboardById(args: {
  workspaceId: string;
  whiteboardId: string;
  includeArchived?: boolean;
}): Promise<WhiteboardDetailDto> {
  const row = await prisma.whiteboard.findFirst({
    where: {
      id: args.whiteboardId,
      workspaceId: args.workspaceId,
      ...(args.includeArchived ? {} : { archivedAt: null }),
    },
    select: {
      ...listSelect,
      documentJson: true,
    },
  });

  if (!row) throw new WhiteboardNotFoundError();

  return {
    ...toListItem(row),
    documentJson: parseWhiteboardDocument(row.documentJson),
  };
}

export async function updateWhiteboard(args: {
  workspaceId: string;
  whiteboardId: string;
  actor: WhiteboardActor;
  title: string;
  description?: string | null;
  documentJson: unknown;
  lastKnownVersionNumber: number;
}): Promise<WhiteboardDetailDto> {
  const existing = await prisma.whiteboard.findFirst({
    where: {
      id: args.whiteboardId,
      workspaceId: args.workspaceId,
      archivedAt: null,
    },
    select: { id: true, versionNumber: true },
  });

  if (!existing) throw new WhiteboardNotFoundError();
  if (existing.versionNumber !== args.lastKnownVersionNumber) {
    throw new WhiteboardVersionConflictError();
  }

  const title = validateTitle(args.title);
  const description = validateDescription(args.description);
  let document: WhiteboardDocumentV1;
  try {
    document = parseWhiteboardDocument(args.documentJson);
  } catch (err) {
    if (err instanceof WhiteboardDocumentValidationError) {
      throw new WhiteboardValidationError(err.message, err.statusCode);
    }
    throw err;
  }

  const row = await prisma.whiteboard.update({
    where: { id: existing.id },
    data: {
      title,
      description,
      documentJson: document as unknown as Prisma.InputJsonValue,
      versionNumber: { increment: 1 },
      updatedById: args.actor.userId,
    },
    select: {
      ...listSelect,
      documentJson: true,
    },
  });

  return {
    ...toListItem(row),
    documentJson: parseWhiteboardDocument(row.documentJson),
  };
}

export async function softDeleteWhiteboard(args: {
  workspaceId: string;
  whiteboardId: string;
  actor: WhiteboardActor;
}): Promise<void> {
  const existing = await prisma.whiteboard.findFirst({
    where: {
      id: args.whiteboardId,
      workspaceId: args.workspaceId,
      archivedAt: null,
    },
    select: { id: true },
  });

  if (!existing) throw new WhiteboardNotFoundError();

  await prisma.whiteboard.update({
    where: { id: existing.id },
    data: {
      archivedAt: new Date(),
      archivedByUserId: args.actor.userId,
      updatedById: args.actor.userId,
    },
  });
}

export async function getWorkspaceIdForWhiteboard(whiteboardId: string): Promise<string | null> {
  const row = await prisma.whiteboard.findFirst({
    where: { id: whiteboardId },
    select: { workspaceId: true },
  });
  return row?.workspaceId ?? null;
}
