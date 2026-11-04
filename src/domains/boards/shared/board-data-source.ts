import type { Prisma } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { buildWhereFromSavedFilterQuery } from '../../filters/shared/build-saved-filter-where.js';
import type { SavedFilterQueryV1 } from '../../filters/shared/saved-filter-query-v1.js';

export type BoardDataSourceMode = 'ALL' | 'TYPES' | 'FILTER';

export type BoardDataSourceV1 =
  | { version: 1; mode: 'ALL' }
  | { version: 1; mode: 'TYPES'; activityTypeIds: string[] }
  | { version: 1; mode: 'FILTER'; savedFilterId: string };

export class BoardDataSourceError extends Error {
  constructor(
    message: string,
    public readonly code: 'VALIDATION' | 'FILTER_UNAVAILABLE' | 'FILTER_FORBIDDEN',
    public readonly statusCode = 400,
  ) {
    super(message);
    this.name = 'BoardDataSourceError';
  }
}

function ensureQueryV1(value: unknown): SavedFilterQueryV1 {
  if (!value || typeof value !== 'object') {
    throw new BoardDataSourceError('Saved filter query is invalid', 'FILTER_UNAVAILABLE', 400);
  }
  const version = typeof (value as { version?: unknown }).version === 'number'
    ? (value as { version: number }).version
    : 1;
  if (version !== 1) {
    throw new BoardDataSourceError('Saved filter query version is unsupported', 'FILTER_UNAVAILABLE', 400);
  }
  return value as SavedFilterQueryV1;
}

const DATA_SOURCE_KEY = 'dataSource';

function isUuidLike(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

/** Parse board configuration fragment; missing/invalid → ALL (for read paths). */
export function parseBoardDataSource(raw: unknown): BoardDataSourceV1 {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { version: 1, mode: 'ALL' };
  }
  const root = raw as Record<string, unknown>;
  const ds = root[DATA_SOURCE_KEY];
  if (!ds || typeof ds !== 'object' || Array.isArray(ds)) {
    return { version: 1, mode: 'ALL' };
  }
  const record = ds as Record<string, unknown>;
  const mode = record.mode;
  if (mode === 'ALL') return { version: 1, mode: 'ALL' };
  if (mode === 'TYPES') {
    const ids = Array.isArray(record.activityTypeIds)
      ? record.activityTypeIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      : [];
    if (ids.length === 0) return { version: 1, mode: 'ALL' };
    return { version: 1, mode: 'TYPES', activityTypeIds: [...new Set(ids)] };
  }
  if (mode === 'FILTER') {
    const savedFilterId = typeof record.savedFilterId === 'string' ? record.savedFilterId.trim() : '';
    if (!savedFilterId) return { version: 1, mode: 'ALL' };
    return { version: 1, mode: 'FILTER', savedFilterId };
  }
  return { version: 1, mode: 'ALL' };
}

/** Strict validate for create/PATCH bodies (throws BoardDataSourceError). */
export function validateBoardDataSourceInput(input: unknown): BoardDataSourceV1 {
  if (input == null) return { version: 1, mode: 'ALL' };
  if (typeof input !== 'object' || Array.isArray(input)) {
    throw new BoardDataSourceError('dataSource must be an object', 'VALIDATION');
  }
  const record = input as Record<string, unknown>;
  const mode = record.mode;
  if (mode === 'ALL' || mode == null) {
    return { version: 1, mode: 'ALL' };
  }
  if (mode === 'TYPES') {
    const ids = Array.isArray(record.activityTypeIds)
      ? record.activityTypeIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      : [];
    const unique = [...new Set(ids)];
    if (unique.length === 0) {
      throw new BoardDataSourceError('TYPES dataSource requires at least one activityTypeId', 'VALIDATION');
    }
    if (unique.some((id) => !isUuidLike(id))) {
      throw new BoardDataSourceError('activityTypeIds must be UUIDs', 'VALIDATION');
    }
    return { version: 1, mode: 'TYPES', activityTypeIds: unique };
  }
  if (mode === 'FILTER') {
    const savedFilterId = typeof record.savedFilterId === 'string' ? record.savedFilterId.trim() : '';
    if (!savedFilterId || !isUuidLike(savedFilterId)) {
      throw new BoardDataSourceError('FILTER dataSource requires a valid savedFilterId', 'VALIDATION');
    }
    return { version: 1, mode: 'FILTER', savedFilterId };
  }
  throw new BoardDataSourceError('dataSource.mode must be ALL, TYPES, or FILTER', 'VALIDATION');
}

/** Merge dataSource into existing configuration JSON without dropping other keys. */
export function mergeConfigurationWithDataSource(
  existing: unknown,
  dataSource: BoardDataSourceV1,
): Prisma.InputJsonValue {
  const out: Record<string, unknown> =
    existing && typeof existing === 'object' && !Array.isArray(existing)
      ? { ...(existing as Record<string, unknown>) }
      : {};
  if (dataSource.mode === 'ALL') {
    out[DATA_SOURCE_KEY] = { version: 1, mode: 'ALL' };
  } else if (dataSource.mode === 'TYPES') {
    out[DATA_SOURCE_KEY] = {
      version: 1,
      mode: 'TYPES',
      activityTypeIds: dataSource.activityTypeIds,
    };
  } else {
    out[DATA_SOURCE_KEY] = {
      version: 1,
      mode: 'FILTER',
      savedFilterId: dataSource.savedFilterId,
    };
  }
  return out as Prisma.InputJsonValue;
}

export async function assertActivityTypeIdsInWorkspace(
  workspaceId: string,
  activityTypeIds: string[],
): Promise<void> {
  const workspace = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { activityTypeSchemeId: true },
  });
  if (!workspace?.activityTypeSchemeId) {
    throw new BoardDataSourceError('Workspace has no activity type scheme', 'VALIDATION');
  }
  const rows = await prisma.activityTypeSchemeAssignment.findMany({
    where: {
      typeId: { in: activityTypeIds },
      schemeLevel: { schemeId: workspace.activityTypeSchemeId },
    },
    select: { typeId: true },
  });
  const found = new Set(rows.map((r) => r.typeId));
  if (activityTypeIds.some((id) => !found.has(id))) {
    throw new BoardDataSourceError(
      'One or more activityTypeIds are not available in this workspace',
      'VALIDATION',
    );
  }
}

/**
 * Resolve Prisma Activity where fragment for a board's data source.
 * Always ANDed with workspaceId by callers.
 * FILTER unavailable → throws (never silent ALL).
 */
export async function resolveBoardDataSourceActivityWhere(args: {
  workspaceId: string;
  configuration: unknown;
  viewerUserId: string;
  globalRole?: string;
}): Promise<Prisma.ActivityWhereInput> {
  const ds = parseBoardDataSource(args.configuration);
  if (ds.mode === 'ALL') {
    return {};
  }
  if (ds.mode === 'TYPES') {
    return { activityTypeId: { in: ds.activityTypeIds } };
  }

  const filter = await prisma.savedFilter.findUnique({
    where: { id: ds.savedFilterId },
    select: {
      id: true,
      ownerUserId: true,
      visibility: true,
      queryJson: true,
      shares: { select: { sharedWithUserId: true } },
    },
  });
  if (!filter) {
    throw new BoardDataSourceError('Saved filter not found for board data source', 'FILTER_UNAVAILABLE', 404);
  }
  const isOwner = filter.ownerUserId === args.viewerUserId;
  const isShared = filter.shares.some((s) => s.sharedWithUserId === args.viewerUserId);
  const isAllUsers = filter.visibility === 'ALL_USERS';
  if (!isOwner && !isShared && !isAllUsers) {
    throw new BoardDataSourceError('Saved filter is not accessible', 'FILTER_FORBIDDEN', 403);
  }

  let query;
  try {
    query = ensureQueryV1(filter.queryJson);
  } catch {
    throw new BoardDataSourceError('Saved filter query is invalid', 'FILTER_UNAVAILABLE', 400);
  }

  const fromFilter = await buildWhereFromSavedFilterQuery(query, args.viewerUserId, args.globalRole);
  return {
    AND: [fromFilter, { workspaceId: args.workspaceId }],
  };
}
