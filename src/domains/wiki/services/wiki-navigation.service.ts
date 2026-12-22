import { wikiPagePath } from '../../../platform/routing/canonical-path.js';
import prisma from '../../../platform/persistence/prisma.js';
import { getOrCreateDefaultWikiSpace } from './wiki-space.service.js';
import { WikiValidationError } from './wiki-page.service.js';
import type {
  WikiNavAncestorItemDto,
  WikiNavAncestorsResponseDto,
  WikiNavBranchItemDto,
  WikiNavBranchResponseDto,
  WikiNavCursorPayload,
} from '../wiki-navigation.types.js';
import {
  WIKI_NAV_DEFAULT_LIMIT,
  WIKI_NAV_MAX_ANCESTOR_DEPTH,
  WIKI_NAV_MAX_LIMIT,
} from '../wiki-navigation.types.js';

type FlatNavRow = {
  id: string;
  parentPageId: string | null;
  wikiSpace: { workspace: { slug: string } };
  routeCode: string;
  title: string;
  slug: string;
  sortOrder: number;
  versionNumber: number;
  updatedAt: Date;
};

const navSelect = {
  id: true,
  parentPageId: true,
  wikiSpace: { select: { workspace: { select: { slug: true } } } },
  routeCode: true,
  title: true,
  slug: true,
  sortOrder: true,
  versionNumber: true,
  updatedAt: true,
} as const;

function encodeCursor(payload: WikiNavCursorPayload): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function decodeCursor(raw: string): WikiNavCursorPayload | null {
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as WikiNavCursorPayload;
    if (
      typeof parsed?.sortOrder !== 'number' ||
      typeof parsed?.title !== 'string' ||
      typeof parsed?.id !== 'string'
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function cursorFromRow(row: FlatNavRow): string {
  return encodeCursor({ sortOrder: row.sortOrder, title: row.title, id: row.id });
}

/** Keyset: rows strictly after (sortOrder, title, id) in ASC order. */
function afterCursorWhere(cursor: WikiNavCursorPayload) {
  return {
    OR: [
      { sortOrder: { gt: cursor.sortOrder } },
      {
        sortOrder: cursor.sortOrder,
        title: { gt: cursor.title },
      },
      {
        sortOrder: cursor.sortOrder,
        title: cursor.title,
        id: { gt: cursor.id },
      },
    ],
  };
}

/** Keyset: rows strictly before (sortOrder, title, id) in ASC order. */
function beforeCursorWhere(cursor: WikiNavCursorPayload) {
  return {
    OR: [
      { sortOrder: { lt: cursor.sortOrder } },
      {
        sortOrder: cursor.sortOrder,
        title: { lt: cursor.title },
      },
      {
        sortOrder: cursor.sortOrder,
        title: cursor.title,
        id: { lt: cursor.id },
      },
    ],
  };
}

function compareNavRows(a: FlatNavRow, b: FlatNavRow): number {
  return a.sortOrder - b.sortOrder || a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
}

async function attachHasChildren(
  wikiSpaceId: string,
  rows: FlatNavRow[]
): Promise<WikiNavBranchItemDto[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const grouped = await prisma.wikiPage.groupBy({
    by: ['parentPageId'],
    where: {
      wikiSpaceId,
      archivedAt: null,
      parentPageId: { in: ids },
    },
    _count: { _all: true },
  });
  const withKids = new Set(
    grouped.filter((g) => g.parentPageId && g._count._all > 0).map((g) => g.parentPageId as string)
  );
  return rows.map((row) => ({
    id: row.id,
    parentId: row.parentPageId,
    canonicalPath: wikiPagePath(row.wikiSpace.workspace.slug, row.title, row.routeCode),
    title: row.title,
    slug: row.slug,
    hasChildren: withKids.has(row.id),
    sortOrder: row.sortOrder,
    versionNumber: row.versionNumber,
    updatedAt: row.updatedAt.toISOString(),
  }));
}

function parseLimit(raw: unknown): number {
  if (raw === undefined || raw === null || raw === '') return WIKI_NAV_DEFAULT_LIMIT;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) {
    throw new WikiValidationError('limit must be a positive integer', 400);
  }
  return Math.min(n, WIKI_NAV_MAX_LIMIT);
}

export type ListWikiBranchParams = {
  workspaceId: string;
  parentId: string;
  limit?: unknown;
  cursor?: unknown;
  aroundPageId?: unknown;
};

/**
 * Bounded direct-children branch for wiki navigation (NG-734-P17).
 * `parentId=root` → `parentPageId IS NULL`.
 */
export async function listWikiBranch(params: ListWikiBranchParams): Promise<WikiNavBranchResponseDto> {
  const space = await getOrCreateDefaultWikiSpace(params.workspaceId);
  const limit = parseLimit(params.limit);
  const parentRaw = params.parentId;
  if (typeof parentRaw !== 'string' || !parentRaw) {
    throw new WikiValidationError('parentId is required', 400);
  }

  let parentPageId: string | null;
  if (parentRaw === 'root') {
    parentPageId = null;
  } else {
    const parent = await prisma.wikiPage.findFirst({
      where: { id: parentRaw, wikiSpaceId: space.id, archivedAt: null },
      select: { id: true },
    });
    if (!parent) {
      throw new WikiValidationError('Parent page not found', 404);
    }
    parentPageId = parent.id;
  }

  const aroundRaw = params.aroundPageId;
  const cursorRaw = params.cursor;
  if (aroundRaw && cursorRaw) {
    throw new WikiValidationError('aroundPageId and cursor cannot be combined', 400);
  }

  const baseWhere = {
    wikiSpaceId: space.id,
    archivedAt: null,
    parentPageId,
  };

  if (typeof aroundRaw === 'string' && aroundRaw) {
    const focus = await prisma.wikiPage.findFirst({
      where: { id: aroundRaw, wikiSpaceId: space.id, archivedAt: null, parentPageId },
      select: navSelect,
    });
    if (!focus) {
      throw new WikiValidationError('Page not found under parent', 404);
    }

    const beforeCount = await prisma.wikiPage.count({
      where: {
        ...baseWhere,
        ...beforeCursorWhere({
          sortOrder: focus.sortOrder,
          title: focus.title,
          id: focus.id,
        }),
      },
    });
    const pageIndex = Math.floor(beforeCount / limit);
    const skip = pageIndex * limit;

    const windowRows = await prisma.wikiPage.findMany({
      where: baseWhere,
      select: navSelect,
      orderBy: [{ sortOrder: 'asc' }, { title: 'asc' }, { id: 'asc' }],
      skip,
      take: limit + 1,
    });

    const hasMore = windowRows.length > limit;
    const pageRows = hasMore ? windowRows.slice(0, limit) : windowRows;
    const items = await attachHasChildren(space.id, pageRows);

    const first = pageRows[0];
    const last = pageRows[pageRows.length - 1];
    const prevCursor =
      skip > 0 && first
        ? cursorFromRow(first)
        : null;
    // prevCursor means "load previous page ending before first" — encode the first row
    // and client uses a dedicated prev fetch; for simplicity expose skip-based prev as
    // the cursor of the first item with a direction flag via separate prev fetch helper.
    // Contract: prevCursor when skip>0 is opaque seek to previous window start via
    // before-page: client calls with cursor=prevCursor&direction=prev — we use
    // only forward cursor in v1 and set prevCursor to encode {..., pageIndex-1}.
    // Simpler: return prevCursor as base64 of { mode:'offset', skip: skip-limit }.
    const prevCursorValue =
      skip > 0
        ? Buffer.from(JSON.stringify({ mode: 'offset', skip: Math.max(0, skip - limit) }), 'utf8').toString(
            'base64url'
          )
        : null;
    const nextCursor = hasMore && last ? cursorFromRow(last) : null;

    // Prefer keyset nextCursor; for prev after aroundPageId use offset mode decoded below.
    void prevCursor;
    return {
      items,
      nextCursor,
      prevCursor: prevCursorValue,
    };
  }

  let where: Record<string, unknown> = { ...baseWhere };
  let offsetModeSkip: number | null = null;

  if (typeof cursorRaw === 'string' && cursorRaw) {
    // Offset cursor from aroundPageId prev page
    try {
      const offsetPayload = JSON.parse(Buffer.from(cursorRaw, 'base64url').toString('utf8')) as {
        mode?: string;
        skip?: number;
      };
      if (offsetPayload?.mode === 'offset' && typeof offsetPayload.skip === 'number') {
        offsetModeSkip = Math.max(0, offsetPayload.skip);
      }
    } catch {
      /* keyset cursor */
    }

    if (offsetModeSkip === null) {
      const cursor = decodeCursor(cursorRaw);
      if (!cursor) {
        throw new WikiValidationError('Invalid cursor', 400);
      }
      where = {
        ...baseWhere,
        ...afterCursorWhere(cursor),
      };
    }
  }

  const take = limit + 1;
  const rows =
    offsetModeSkip !== null
      ? await prisma.wikiPage.findMany({
          where: baseWhere,
          select: navSelect,
          orderBy: [{ sortOrder: 'asc' }, { title: 'asc' }, { id: 'asc' }],
          skip: offsetModeSkip,
          take,
        })
      : await prisma.wikiPage.findMany({
          where,
          select: navSelect,
          orderBy: [{ sortOrder: 'asc' }, { title: 'asc' }, { id: 'asc' }],
          take,
        });

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  // Ensure stable order (Prisma should already)
  pageRows.sort(compareNavRows);
  const items = await attachHasChildren(space.id, pageRows);
  const last = pageRows[pageRows.length - 1];
  const nextCursor = hasMore && last ? cursorFromRow(last) : null;

  let prevCursor: string | null = null;
  if (offsetModeSkip !== null && offsetModeSkip > 0) {
    prevCursor = Buffer.from(
      JSON.stringify({ mode: 'offset', skip: Math.max(0, offsetModeSkip - limit) }),
      'utf8'
    ).toString('base64url');
  }

  return { items, nextCursor, prevCursor };
}

/**
 * Root → immediate parent ancestor chain for deep-link expansion (NG-734-P17).
 * Bounded Prisma parent walk (Q734P17.5 default until profiling says otherwise).
 */
export async function getWikiPageAncestors(pageId: string): Promise<WikiNavAncestorsResponseDto> {
  const page = await prisma.wikiPage.findFirst({
    where: { id: pageId, archivedAt: null },
    select: {
      id: true,
      wikiSpace: { select: { workspace: { select: { slug: true } } } },
      parentPageId: true,
      wikiSpaceId: true,
    },
  });
  if (!page) {
    throw new WikiValidationError('Page not found', 404);
  }

  const chain: WikiNavAncestorItemDto[] = [];
  let cursor: string | null = page.parentPageId;
  const seen = new Set<string>([page.id]);

  while (cursor) {
    if (chain.length >= WIKI_NAV_MAX_ANCESTOR_DEPTH) {
      throw new WikiValidationError('Wiki hierarchy depth exceeded', 422);
    }
    if (seen.has(cursor)) {
      throw new WikiValidationError('Wiki hierarchy cycle detected', 409);
    }
    seen.add(cursor);

    const row: {
      id: string;
      parentPageId: string | null;
      title: string;
      routeCode: string;
      slug: string;
      sortOrder: number;
      wikiSpaceId: string;
      archivedAt: Date | null;
    } | null = await prisma.wikiPage.findFirst({
      where: { id: cursor },
      select: {
        id: true,
        parentPageId: true,
        title: true,
        routeCode: true,
        slug: true,
        sortOrder: true,
        wikiSpaceId: true,
        archivedAt: true,
      },
    });

    if (!row || row.archivedAt || row.wikiSpaceId !== page.wikiSpaceId) {
      break;
    }

    chain.push({
      id: row.id,
      parentId: row.parentPageId,
      title: row.title,
      canonicalPath: wikiPagePath(page.wikiSpace.workspace.slug, row.title, row.routeCode),
      slug: row.slug,
      sortOrder: row.sortOrder,
    });
    cursor = row.parentPageId;
  }

  chain.reverse();
  return { items: chain };
}
