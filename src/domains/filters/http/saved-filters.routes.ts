import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken, requireSystemAdmin } from '../../../platform/auth/auth-middleware.js';
import { buildActivitySearchWhere } from '../../search/shared/build-where.js';

const router = Router();

type SavedFilterQueryV1 = {
  version: 1;
  q?: string;
  workspaceIds?: string[];
  typeKeys?: string[];
  statusKeys?: string[];
  assigneeIds?: string[];
  reporterIds?: string[];
  sort?: { field?: string; direction?: string };
  pageSize?: number;
};

function ensureQueryV1(value: unknown): SavedFilterQueryV1 {
  if (!value || typeof value !== 'object') {
    const err: any = new Error('Invalid queryJson');
    err.code = 'INVALID_QUERY';
    throw err;
  }
  const v = value as any;
  const version = typeof v.version === 'number' ? v.version : 1;
  if (version !== 1) {
    const err: any = new Error('Unsupported queryJson version');
    err.code = 'UNSUPPORTED_VERSION';
    err.version = version;
    throw err;
  }
  return v as SavedFilterQueryV1;
}

function uniqSorted(values: string[] | undefined): string[] {
  return Array.from(new Set((values || []).filter(Boolean))).sort((a, b) => a.localeCompare(b));
}

function toCsv(values: string[] | undefined): string | undefined {
  const v = uniqSorted(values);
  return v.length ? v.join(',') : undefined;
}

function canonicalUrlFromQueryJson(query: SavedFilterQueryV1): string {
  const q = typeof query.q === 'string' ? query.q.trim() : '';
  const sortField = query.sort?.field || 'updatedAt';
  const sortDirection = query.sort?.direction === 'asc' ? 'asc' : 'desc';
  const pageSize = typeof query.pageSize === 'number' ? query.pageSize : 50;

  const params = new URLSearchParams();
  if (q) params.set('q', q);
  const workspaceIds = toCsv(query.workspaceIds);
  const typeKeys = toCsv(query.typeKeys);
  const statusKeys = toCsv(query.statusKeys);
  const assigneeIds = toCsv(query.assigneeIds);
  const reporterIds = toCsv(query.reporterIds);
  if (workspaceIds) params.set('workspaceIds', workspaceIds);
  if (typeKeys) params.set('typeKeys', typeKeys);
  if (statusKeys) params.set('statusKeys', statusKeys);
  if (assigneeIds) params.set('assigneeIds', assigneeIds);
  if (reporterIds) params.set('reporterIds', reporterIds);
  params.set('sort', `${sortField}:${sortDirection}`);
  params.set('pageSize', String(pageSize));

  const qs = params.toString();
  return qs ? `/home/search?${qs}` : '/home/search';
}

async function validateReferences(query: SavedFilterQueryV1) {
  const invalid: Array<{ kind: string; values: string[] }> = [];

  const [workspaces, statuses, types] = await Promise.all([
    prisma.workspace.findMany({
      where: { id: { in: uniqSorted(query.workspaceIds) } },
      select: { id: true },
    }),
    prisma.activityStatus.findMany({
      where: { key: { in: uniqSorted(query.statusKeys) } },
      select: { key: true },
    }),
    prisma.activityType.findMany({
      where: { key: { in: uniqSorted(query.typeKeys) } },
      select: { key: true },
    }),
  ]);

  const workspaceIds = uniqSorted(query.workspaceIds);
  const statusKeys = uniqSorted(query.statusKeys);
  const typeKeys = uniqSorted(query.typeKeys);

  const foundWorkspace = new Set(workspaces.map((w) => w.id));
  const foundStatus = new Set(statuses.map((s) => s.key));
  const foundType = new Set(types.map((t) => t.key));

  const missingWorkspaceIds = workspaceIds.filter((id) => !foundWorkspace.has(id));
  const missingStatusKeys = statusKeys.filter((k) => !foundStatus.has(k));
  const missingTypeKeys = typeKeys.filter((k) => !foundType.has(k));

  if (missingWorkspaceIds.length) invalid.push({ kind: 'workspaceIds', values: missingWorkspaceIds });
  if (missingStatusKeys.length) invalid.push({ kind: 'statusKeys', values: missingStatusKeys });
  if (missingTypeKeys.length) invalid.push({ kind: 'typeKeys', values: missingTypeKeys });

  if (invalid.length) {
    const err: any = new Error('Invalid references in saved filter');
    err.code = 'INVALID_REFERENCES';
    err.invalid = invalid;
    throw err;
  }
}

function canReadSavedFilter({
  userId,
  visibility,
  ownerUserId,
  sharedWithUserIds,
}: {
  userId: string;
  visibility: string;
  ownerUserId: string;
  sharedWithUserIds: string[];
}) {
  if (ownerUserId === userId) return true;
  if (visibility === 'ALL_USERS') return true;
  if (sharedWithUserIds.includes(userId)) return true;
  return false;
}

function canEditSavedFilter({
  userId,
  ownerUserId,
}: {
  userId: string;
  ownerUserId: string;
}) {
  return ownerUserId === userId;
}

// GET /api/saved-filters
// Lists: owned by me, shared-with-me, all-users (ordering locked in NG-078).
router.get('/', authenticateToken, async (req, res) => {
  try {
    const userId = (req as any).user.userId as string;

    const [owned, sharedWithMe, allUsers] = await Promise.all([
      prisma.savedFilter.findMany({
        where: { ownerUserId: userId },
        select: {
          id: true,
          ownerUserId: true,
          name: true,
          slug: true,
          description: true,
          visibility: true,
          canonicalUrl: true,
          queryJson: true,
          columnsJson: true,
          selectedFields: true,
          updatedAt: true,
        },
        orderBy: { updatedAt: 'desc' },
        take: 50,
      }),
      prisma.savedFilter.findMany({
        where: { shares: { some: { sharedWithUserId: userId } } },
        select: {
          id: true,
          ownerUserId: true,
          name: true,
          slug: true,
          description: true,
          visibility: true,
          canonicalUrl: true,
          queryJson: true,
          columnsJson: true,
          selectedFields: true,
          updatedAt: true,
          shares: { select: { sharedWithUserId: true } },
        },
        orderBy: { updatedAt: 'desc' },
        take: 50,
      }),
      prisma.savedFilter.findMany({
        where: { visibility: 'ALL_USERS' },
        select: {
          id: true,
          ownerUserId: true,
          name: true,
          slug: true,
          description: true,
          visibility: true,
          canonicalUrl: true,
          queryJson: true,
          columnsJson: true,
          selectedFields: true,
          updatedAt: true,
        },
        orderBy: { updatedAt: 'desc' },
        take: 50,
      }),
    ]);

    // Batched counts policy (MVP0): compute counts server-side, bounded.
    // We only compute counts for the first 20 items per group to avoid N+1 explosion.
    const withCounts = async (rows: any[]) => {
      const limited = rows.slice(0, 20);
      const rest = rows.slice(20);
      const counts = await Promise.all(
        limited.map(async (sf) => {
          const query = ensureQueryV1(sf.queryJson);
          const effectiveWorkspaceIds =
            Array.isArray(query.workspaceIds) && query.workspaceIds.length ? query.workspaceIds : null;
          const where = buildActivitySearchWhere({
            effectiveWorkspaceIds,
            q: typeof query.q === 'string' ? query.q.trim() : '',
            assigneeIds: Array.isArray(query.assigneeIds) ? query.assigneeIds : [],
            reporterIds: Array.isArray(query.reporterIds) ? query.reporterIds : [],
            typeKeys: Array.isArray(query.typeKeys) ? query.typeKeys : [],
            statusKeys: Array.isArray(query.statusKeys) ? query.statusKeys : [],
          });
          const count = await prisma.activity.count({ where });
          return { ...sf, updatedAt: sf.updatedAt.toISOString(), resultCount: count };
        }),
      );
      return [
        ...counts,
        ...rest.map((sf) => ({ ...sf, updatedAt: sf.updatedAt.toISOString(), resultCount: null })),
      ];
    };

    return res.json({
      owned: await withCounts(owned),
      sharedWithMe: await withCounts(sharedWithMe),
      allUsers: await withCounts(allUsers),
      meta: { ordering: ['owned', 'sharedWithMe', 'allUsers'], counts: { computedForFirstN: 20 } },
    });
  } catch (error: any) {
    console.error('Saved filters list error:', error);
    return res.status(500).json({ error: 'Failed to list saved filters' });
  }
});

// GET /api/saved-filters/:id
router.get('/:id', authenticateToken, async (req, res) => {
  try {
    const userId = (req as any).user.userId as string;
    const id = req.params.id;

    const sf = await prisma.savedFilter.findUnique({
      where: { id },
      select: {
        id: true,
        ownerUserId: true,
        name: true,
        slug: true,
        description: true,
        visibility: true,
        queryJson: true,
        canonicalUrl: true,
        columnsJson: true,
        selectedFields: true,
        createdAt: true,
        updatedAt: true,
        shares: { select: { sharedWithUserId: true } },
      },
    });

    if (!sf) return res.status(404).json({ error: 'Saved filter not found' });

    const sharedWithUserIds = sf.shares.map((s) => s.sharedWithUserId);
    if (
      !canReadSavedFilter({
        userId,
        visibility: sf.visibility,
        ownerUserId: sf.ownerUserId,
        sharedWithUserIds,
      })
    ) {
      return res.status(403).json({ error: 'Not authorized to view this saved filter' });
    }

    return res.json({
      ...sf,
      createdAt: sf.createdAt.toISOString(),
      updatedAt: sf.updatedAt.toISOString(),
      sharedWithUserIds,
    });
  } catch (error) {
    console.error('Saved filter GET error:', error);
    return res.status(500).json({ error: 'Failed to load saved filter' });
  }
});

// POST /api/saved-filters
router.post('/', authenticateToken, async (req, res) => {
  try {
    const userId = (req as any).user.userId as string;
    const globalRole = (req as any).user.globalRole as string;

    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (!name) return res.status(400).json({ error: 'name is required' });

    const slug = typeof req.body?.slug === 'string' ? req.body.slug.trim() : null;
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : null;

    const rawQueryJson = req.body?.queryJson;
    const queryJson = ensureQueryV1(rawQueryJson);
    await validateReferences(queryJson);
    const canonicalUrl = canonicalUrlFromQueryJson(queryJson);

    const visibility =
      req.body?.visibility === 'ALL_USERS' || req.body?.visibility === 'SHARED'
        ? req.body.visibility
        : 'PRIVATE';
    if (visibility === 'ALL_USERS') {
      // enforce admin-only global publishing
      if (globalRole !== 'SYSTEM_ADMIN') return res.status(403).json({ error: 'System admin required for ALL_USERS' });
    }

    const sharedWithUserIds: string[] = Array.isArray(req.body?.sharedWithUserIds)
      ? req.body.sharedWithUserIds.filter((v: any) => typeof v === 'string' && v.trim())
      : [];

    const saved = await prisma.savedFilter.create({
      data: {
        ownerUserId: userId,
        name,
        slug: slug || undefined,
        description: description || undefined,
        visibility,
        queryJson,
        canonicalUrl,
        columnsJson: req.body?.columnsJson ?? undefined,
        selectedFields: req.body?.selectedFields ?? undefined,
        shares:
          sharedWithUserIds.length > 0
            ? {
                createMany: {
                  data: sharedWithUserIds.map((u) => ({ sharedWithUserId: u })),
                  skipDuplicates: true,
                },
              }
            : undefined,
      },
      select: { id: true, updatedAt: true, canonicalUrl: true },
    });

    return res.status(201).json({ id: saved.id, canonicalUrl: saved.canonicalUrl, updatedAt: saved.updatedAt.toISOString() });
  } catch (error: any) {
    if (error?.code === 'UNSUPPORTED_VERSION') {
      return res.status(400).json({ error: 'Unsupported queryJson version', version: error.version });
    }
    if (error?.code === 'INVALID_QUERY') {
      return res.status(400).json({ error: 'Invalid queryJson' });
    }
    if (error?.code === 'INVALID_REFERENCES') {
      return res.status(400).json({ error: 'Invalid references', invalid: error.invalid });
    }
    console.error('Saved filter POST error:', error);
    return res.status(500).json({ error: 'Failed to create saved filter' });
  }
});

// PATCH /api/saved-filters/:id
router.patch('/:id', authenticateToken, async (req, res) => {
  try {
    const userId = (req as any).user.userId as string;
    const globalRole = (req as any).user.globalRole as string;
    const id = req.params.id;

    const existing = await prisma.savedFilter.findUnique({
      where: { id },
      select: { ownerUserId: true, visibility: true },
    });
    if (!existing) return res.status(404).json({ error: 'Saved filter not found' });
    if (!canEditSavedFilter({ userId, ownerUserId: existing.ownerUserId })) {
      return res.status(403).json({ error: 'Not authorized to edit this saved filter' });
    }

    const patch: any = {};

    if (typeof req.body?.name === 'string') patch.name = req.body.name.trim();
    if (typeof req.body?.slug === 'string') patch.slug = req.body.slug.trim() || null;
    if (typeof req.body?.description === 'string') patch.description = req.body.description.trim() || null;

    if (req.body?.visibility) {
      const nextVisibility =
        req.body.visibility === 'ALL_USERS' || req.body.visibility === 'SHARED' ? req.body.visibility : 'PRIVATE';
      if (nextVisibility === 'ALL_USERS' && globalRole !== 'SYSTEM_ADMIN') {
        return res.status(403).json({ error: 'System admin required for ALL_USERS' });
      }
      patch.visibility = nextVisibility;
    }

    if (req.body?.queryJson !== undefined) {
      const queryJson = ensureQueryV1(req.body.queryJson);
      await validateReferences(queryJson);
      patch.queryJson = queryJson;
      patch.canonicalUrl = canonicalUrlFromQueryJson(queryJson);
    }

    if (req.body?.columnsJson !== undefined) patch.columnsJson = req.body.columnsJson;
    if (req.body?.selectedFields !== undefined) patch.selectedFields = req.body.selectedFields;

    const sharedWithUserIds: string[] | null =
      req.body?.sharedWithUserIds === undefined
        ? null
        : Array.isArray(req.body.sharedWithUserIds)
          ? req.body.sharedWithUserIds.filter((v: any) => typeof v === 'string' && v.trim())
          : [];

    const saved = await prisma.savedFilter.update({
      where: { id },
      data: {
        ...patch,
        ...(sharedWithUserIds
          ? {
              shares: {
                deleteMany: {},
                createMany: { data: sharedWithUserIds.map((u) => ({ sharedWithUserId: u })), skipDuplicates: true },
              },
            }
          : {}),
      },
      select: { id: true, canonicalUrl: true, updatedAt: true },
    });

    return res.json({ id: saved.id, canonicalUrl: saved.canonicalUrl, updatedAt: saved.updatedAt.toISOString() });
  } catch (error: any) {
    if (error?.code === 'UNSUPPORTED_VERSION') {
      return res.status(400).json({ error: 'Unsupported queryJson version', version: error.version });
    }
    if (error?.code === 'INVALID_QUERY') {
      return res.status(400).json({ error: 'Invalid queryJson' });
    }
    if (error?.code === 'INVALID_REFERENCES') {
      return res.status(400).json({ error: 'Invalid references', invalid: error.invalid });
    }
    console.error('Saved filter PATCH error:', error);
    return res.status(500).json({ error: 'Failed to update saved filter' });
  }
});

// DELETE /api/saved-filters/:id
router.delete('/:id', authenticateToken, async (req, res) => {
  try {
    const userId = (req as any).user.userId as string;
    const id = req.params.id;

    const existing = await prisma.savedFilter.findUnique({
      where: { id },
      select: { ownerUserId: true },
    });
    if (!existing) return res.status(404).json({ error: 'Saved filter not found' });
    if (!canEditSavedFilter({ userId, ownerUserId: existing.ownerUserId })) {
      return res.status(403).json({ error: 'Not authorized to delete this saved filter' });
    }

    await prisma.savedFilter.delete({ where: { id } });
    return res.status(204).send();
  } catch (error) {
    console.error('Saved filter DELETE error:', error);
    return res.status(500).json({ error: 'Failed to delete saved filter' });
  }
});

export default router;

