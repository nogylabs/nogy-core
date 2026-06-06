import type { Prisma } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';

export type ArchiveItemKind = 'activity' | 'wiki' | 'whiteboard';

export type ArchiveListItem = {
  kind: ArchiveItemKind;
  id: string;
  key: string;
  typeLabel: string;
  summary: string;
  archivedAt: string;
  archivedBy: { id: string; email: string | null; fullName: string | null } | null;
};

const ARCHIVE_LIMIT_MAX = 50;

function mapUser(u: { id: string; email: string | null; fullName: string | null } | null) {
  if (!u) return null;
  return { id: u.id, email: u.email, fullName: u.fullName };
}

function clampLimit(raw: unknown): number {
  const n = typeof raw === 'string' ? parseInt(raw, 10) : Number(raw);
  if (!Number.isFinite(n) || n <= 0) return ARCHIVE_LIMIT_MAX;
  return Math.min(ARCHIVE_LIMIT_MAX, n);
}

function clampOffset(raw: unknown): number {
  const n = typeof raw === 'string' ? parseInt(raw, 10) : Number(raw);
  if (!Number.isFinite(n) || n < 0) return 0;
  return n;
}

function buildSearchQ(q: string | undefined): string | undefined {
  const trimmed = q?.trim();
  return trimmed ? trimmed : undefined;
}

export async function getArchiveCounts(workspaceId: string): Promise<{
  activities: number;
  wikiPages: number;
  whiteboards: number;
  total: number;
}> {
  const base = { workspaceId, archivedAt: { not: null } as const };
  const [activities, wikiPages, whiteboards] = await Promise.all([
    prisma.activity.count({ where: base }),
    prisma.wikiPage.count({ where: { archivedAt: { not: null }, wikiSpace: { workspaceId } } }),
    prisma.whiteboard.count({ where: base }),
  ]);
  return { activities, wikiPages, whiteboards, total: activities + wikiPages + whiteboards };
}

export async function listArchivedActivities(args: {
  workspaceId: string;
  limit?: unknown;
  offset?: unknown;
  q?: string;
}): Promise<{ items: ArchiveListItem[]; total: number; limit: number; offset: number }> {
  const limit = clampLimit(args.limit);
  const offset = clampOffset(args.offset);
  const q = buildSearchQ(args.q);

  const where: Prisma.ActivityWhereInput = {
    workspaceId: args.workspaceId,
    archivedAt: { not: null },
    ...(q
      ? {
          OR: [
            { key: { contains: q, mode: 'insensitive' } },
            { summary: { contains: q, mode: 'insensitive' } },
          ],
        }
      : {}),
  };

  const [total, rows] = await Promise.all([
    prisma.activity.count({ where }),
    prisma.activity.findMany({
      where,
      select: {
        id: true,
        key: true,
        summary: true,
        archivedAt: true,
        archivedBy: { select: { id: true, email: true, fullName: true } },
        activityType: { select: { name: true } },
      },
      orderBy: { archivedAt: 'desc' },
      skip: offset,
      take: limit,
    }),
  ]);

  return {
    items: rows.map((r) => ({
      kind: 'activity' as const,
      id: r.id,
      key: r.key,
      typeLabel: r.activityType.name,
      summary: r.summary,
      archivedAt: r.archivedAt!.toISOString(),
      archivedBy: mapUser(r.archivedBy),
    })),
    total,
    limit,
    offset,
  };
}

export async function listArchivedWikiPages(args: {
  workspaceId: string;
  limit?: unknown;
  offset?: unknown;
  q?: string;
}): Promise<{ items: ArchiveListItem[]; total: number; limit: number; offset: number }> {
  const limit = clampLimit(args.limit);
  const offset = clampOffset(args.offset);
  const q = buildSearchQ(args.q);

  const where: Prisma.WikiPageWhereInput = {
    archivedAt: { not: null },
    wikiSpace: { workspaceId: args.workspaceId },
    ...(q
      ? {
          OR: [
            { title: { contains: q, mode: 'insensitive' } },
            { slug: { contains: q, mode: 'insensitive' } },
          ],
        }
      : {}),
  };

  const [total, rows] = await Promise.all([
    prisma.wikiPage.count({ where }),
    prisma.wikiPage.findMany({
      where,
      select: {
        id: true,
        title: true,
        slug: true,
        archivedAt: true,
        archivedBy: { select: { id: true, email: true, fullName: true } },
      },
      orderBy: { archivedAt: 'desc' },
      skip: offset,
      take: limit,
    }),
  ]);

  return {
    items: rows.map((r) => ({
      kind: 'wiki' as const,
      id: r.id,
      key: r.slug,
      typeLabel: 'Wiki page',
      summary: r.title,
      archivedAt: r.archivedAt!.toISOString(),
      archivedBy: mapUser(r.archivedBy),
    })),
    total,
    limit,
    offset,
  };
}

export async function listArchivedWhiteboards(args: {
  workspaceId: string;
  limit?: unknown;
  offset?: unknown;
  q?: string;
}): Promise<{ items: ArchiveListItem[]; total: number; limit: number; offset: number }> {
  const limit = clampLimit(args.limit);
  const offset = clampOffset(args.offset);
  const q = buildSearchQ(args.q);

  const where: Prisma.WhiteboardWhereInput = {
    workspaceId: args.workspaceId,
    archivedAt: { not: null },
    ...(q
      ? {
          OR: [
            { title: { contains: q, mode: 'insensitive' } },
            { description: { contains: q, mode: 'insensitive' } },
          ],
        }
      : {}),
  };

  const [total, rows] = await Promise.all([
    prisma.whiteboard.count({ where }),
    prisma.whiteboard.findMany({
      where,
      select: {
        id: true,
        title: true,
        archivedAt: true,
        archivedBy: { select: { id: true, email: true, fullName: true } },
      },
      orderBy: { archivedAt: 'desc' },
      skip: offset,
      take: limit,
    }),
  ]);

  return {
    items: rows.map((r) => ({
      kind: 'whiteboard' as const,
      id: r.id,
      key: r.id.slice(0, 8),
      typeLabel: 'Whiteboard',
      summary: r.title,
      archivedAt: r.archivedAt!.toISOString(),
      archivedBy: mapUser(r.archivedBy),
    })),
    total,
    limit,
    offset,
  };
}

export async function listAllArchivedItems(args: {
  workspaceId: string;
  limit?: unknown;
  offset?: unknown;
  q?: string;
}): Promise<{ items: ArchiveListItem[]; total: number; limit: number; offset: number }> {
  const limit = clampLimit(args.limit);
  const offset = clampOffset(args.offset);
  const q = buildSearchQ(args.q);

  const [activities, wikiPages, whiteboards] = await Promise.all([
    listArchivedActivities({ workspaceId: args.workspaceId, limit: ARCHIVE_LIMIT_MAX, offset: 0, q }),
    listArchivedWikiPages({ workspaceId: args.workspaceId, limit: ARCHIVE_LIMIT_MAX, offset: 0, q }),
    listArchivedWhiteboards({ workspaceId: args.workspaceId, limit: ARCHIVE_LIMIT_MAX, offset: 0, q }),
  ]);

  const merged = [...activities.items, ...wikiPages.items, ...whiteboards.items].sort(
    (a, b) => new Date(b.archivedAt).getTime() - new Date(a.archivedAt).getTime()
  );
  const total = activities.total + wikiPages.total + whiteboards.total;
  const items = merged.slice(offset, offset + limit);

  return { items, total, limit, offset };
}
