import { activityDetailPath } from '../../../platform/routing/canonical-path.js';
import prisma from '../../../platform/persistence/prisma.js';

/**
 * NG-759-P5/P8 — permission-safe activity counts for catalogue entities.
 * Values are JSON arrays of catalogue UUIDs in ActivityFieldValue.stringValue
 * for PRODUCT / SERVICE / COMPONENT / VERSION (explicit association only — Q26).
 *
 * NG-790 — product counters also roll up activities whose VERSION references any
 * ProductVersion of that product (VERSION-only links previously under-counted).
 */

export type CatalogueActivityBucket = 'total' | 'open' | 'completed';

export type CatalogueActivitySummary = {
  entityKind: 'product' | 'service' | 'component' | 'version';
  entityId: string;
  bindingReady: boolean;
  counts: Record<CatalogueActivityBucket, number>;
  recent: Array<{
    id: string;
    key: string;
    summary: string;
    canonicalPath: string;
    statusKey: string;
    statusCategory: string;
    workspaceId: string;
    updatedAt: string;
  }>;
  viewAllQuery: {
    catalogueEntityKind: string;
    catalogueEntityId: string;
  };
  note?: string;
};

const FIELD_KEY_BY_KIND: Record<CatalogueActivitySummary['entityKind'], string> = {
  product: 'PRODUCT',
  service: 'SERVICE',
  component: 'COMPONENT',
  version: 'VERSION',
};

type ActivityLite = {
  workspace: { slug: string };
  id: string;
  key: string;
  summary: string;
  workspaceId: string;
  updatedAt: Date;
  currentStatus: { key: string; category: string } | null;
};

function parseUuidArray(raw: string | null | undefined): string[] {
  try {
    const parsed = JSON.parse(raw || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.map(String);
  } catch {
    return [];
  }
}

async function loadFieldId(key: string): Promise<string | null> {
  const field = await prisma.fieldDefinition.findUnique({
    where: { key },
    select: { id: true },
  });
  return field?.id ?? null;
}

async function collectMatchedActivities(params: {
  fieldId: string;
  needles: string[];
  take?: number;
}): Promise<Map<string, ActivityLite>> {
  const needles = [...new Set(params.needles.filter(Boolean))];
  const out = new Map<string, ActivityLite>();
  if (!needles.length) return out;

  const orContains = needles.map((id) => ({ stringValue: { contains: id } }));
  const valueRows = await prisma.activityFieldValue.findMany({
    where: {
      fieldId: params.fieldId,
      OR: orContains,
    },
    select: {
      stringValue: true,
      activity: {
        select: {
          id: true,
          key: true,
          summary: true,
          workspace: { select: { slug: true } },
          workspaceId: true,
          updatedAt: true,
          currentStatus: { select: { key: true, category: true } },
        },
      },
    },
    take: params.take ?? 5000,
    orderBy: { updatedAt: 'desc' },
  });

  const needleSet = new Set(needles);
  for (const row of valueRows) {
    const ids = parseUuidArray(row.stringValue);
    if (!ids.some((id) => needleSet.has(id))) continue;
    out.set(row.activity.id, row.activity);
  }
  return out;
}

function summarizeActivities(matched: ActivityLite[]): {
  counts: Record<CatalogueActivityBucket, number>;
  recent: CatalogueActivitySummary['recent'];
} {
  let open = 0;
  let completed = 0;
  for (const a of matched) {
    if (a.currentStatus?.category === 'DONE') completed += 1;
    else open += 1;
  }
  const recent = matched
    .slice()
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
    .slice(0, 40)
    .map((a) => ({
      id: a.id,
      canonicalPath: activityDetailPath(a.workspace.slug, a.key),
      key: a.key,
      summary: a.summary,
      statusKey: a.currentStatus?.key || '',
      statusCategory: a.currentStatus?.category || '',
      workspaceId: a.workspaceId,
      updatedAt: a.updatedAt.toISOString(),
    }));
  return { counts: { total: matched.length, open, completed }, recent };
}

export async function getCatalogueActivitySummary(params: {
  entityKind: CatalogueActivitySummary['entityKind'];
  entityId: string;
  fieldBindingReady?: boolean;
}): Promise<CatalogueActivitySummary> {
  const bindingReady = params.fieldBindingReady !== false;
  const base = {
    entityKind: params.entityKind,
    entityId: params.entityId,
    viewAllQuery: {
      catalogueEntityKind: params.entityKind,
      catalogueEntityId: params.entityId,
    },
  };

  if (!bindingReady) {
    return {
      ...base,
      bindingReady: false,
      counts: { total: 0, open: 0, completed: 0 },
      recent: [],
      note: 'Activity counters activate after P8 field binding (explicit association only)',
    };
  }

  const fieldKey = FIELD_KEY_BY_KIND[params.entityKind];
  const fieldId = await loadFieldId(fieldKey);
  if (!fieldId) {
    return {
      ...base,
      bindingReady: true,
      counts: { total: 0, open: 0, completed: 0 },
      recent: [],
      note: `Field ${fieldKey} not seeded yet`,
    };
  }

  const byActivity = await collectMatchedActivities({
    fieldId,
    needles: [params.entityId],
    take: 5000,
  });

  // NG-790 — product surface also includes VERSION-linked activities for this product.
  if (params.entityKind === 'product') {
    const versions = await prisma.productVersion.findMany({
      where: { productEntityId: params.entityId },
      select: { id: true },
    });
    const versionIds = versions.map((v) => v.id);
    if (versionIds.length) {
      const versionFieldId = await loadFieldId('VERSION');
      if (versionFieldId) {
        const viaVersion = await collectMatchedActivities({
          fieldId: versionFieldId,
          needles: versionIds,
          take: 5000,
        });
        for (const [id, activity] of viaVersion) {
          if (!byActivity.has(id)) byActivity.set(id, activity);
        }
      }
    }
  }

  const matched = [...byActivity.values()];
  const { counts, recent } = summarizeActivities(matched);

  return {
    ...base,
    bindingReady: true,
    counts,
    recent,
  };
}

export type CatalogueListActivityCounts = {
  total: number;
  open: number;
  completed: number;
  bindingReady: boolean;
};

/**
 * NG-759-P11 — batch activity totals for catalogue list rows (same explicit UUID match as summary).
 * NG-790 — product rows include VERSION rollup.
 */
export async function getCatalogueActivityCountsForIds(params: {
  entityKind: CatalogueActivitySummary['entityKind'];
  entityIds: string[];
}): Promise<Map<string, CatalogueListActivityCounts>> {
  const out = new Map<string, CatalogueListActivityCounts>();
  const empty: CatalogueListActivityCounts = {
    total: 0,
    open: 0,
    completed: 0,
    bindingReady: true,
  };
  for (const id of params.entityIds) out.set(id, { ...empty });
  if (!params.entityIds.length) return out;

  const fieldKey = FIELD_KEY_BY_KIND[params.entityKind];
  const fieldId = await loadFieldId(fieldKey);
  if (!fieldId) {
    for (const id of params.entityIds) {
      out.set(id, { total: 0, open: 0, completed: 0, bindingReady: false });
    }
    return out;
  }

  const idSet = new Set(params.entityIds);
  const orContains = params.entityIds.map((id) => ({ stringValue: { contains: id } }));
  const valueRows = await prisma.activityFieldValue.findMany({
    where: {
      fieldId,
      OR: orContains,
    },
    select: {
      stringValue: true,
      activity: {
        select: {
          id: true,
          currentStatus: { select: { category: true } },
        },
      },
    },
    take: 5000,
  });

  type Tally = { total: number; open: number; completed: number; activityIds: Set<string> };
  const tallies = new Map<string, Tally>();
  for (const id of params.entityIds) {
    tallies.set(id, { total: 0, open: 0, completed: 0, activityIds: new Set() });
  }

  const bump = (entityId: string, activityId: string, done: boolean) => {
    const t = tallies.get(entityId);
    if (!t || t.activityIds.has(activityId)) return;
    t.activityIds.add(activityId);
    t.total += 1;
    if (done) t.completed += 1;
    else t.open += 1;
  };

  for (const row of valueRows) {
    const parsed = parseUuidArray(row.stringValue);
    const matchedIds = [...new Set(parsed.filter((id) => idSet.has(id)))];
    if (!matchedIds.length) continue;
    const done = row.activity.currentStatus?.category === 'DONE';
    for (const id of matchedIds) bump(id, row.activity.id, done);
  }

  if (params.entityKind === 'product') {
    const versions = await prisma.productVersion.findMany({
      where: { productEntityId: { in: params.entityIds } },
      select: { id: true, productEntityId: true },
    });
    if (versions.length) {
      const versionFieldId = await loadFieldId('VERSION');
      if (versionFieldId) {
        const versionToProduct = new Map(versions.map((v) => [v.id, v.productEntityId]));
        const versionIds = versions.map((v) => v.id);
        const versionOr = versionIds.map((id) => ({ stringValue: { contains: id } }));
        const versionRows = await prisma.activityFieldValue.findMany({
          where: {
            fieldId: versionFieldId,
            OR: versionOr,
          },
          select: {
            stringValue: true,
            activity: {
              select: {
                id: true,
                currentStatus: { select: { category: true } },
              },
            },
          },
          take: 5000,
        });
        for (const row of versionRows) {
          const parsed = parseUuidArray(row.stringValue);
          const done = row.activity.currentStatus?.category === 'DONE';
          const productIds = new Set<string>();
          for (const vid of parsed) {
            const pid = versionToProduct.get(vid);
            if (pid) productIds.add(pid);
          }
          for (const pid of productIds) bump(pid, row.activity.id, done);
        }
      }
    }
  }

  for (const [id, t] of tallies) {
    out.set(id, {
      total: t.total,
      open: t.open,
      completed: t.completed,
      bindingReady: true,
    });
  }
  return out;
}

/** Count activities in one workspace that explicitly reference a catalogue entity UUID. */
export async function countCatalogueActivitiesInWorkspace(params: {
  entityKind: CatalogueActivitySummary['entityKind'];
  entityId: string;
  workspaceId: string;
}): Promise<number> {
  const fieldKey = FIELD_KEY_BY_KIND[params.entityKind];
  const fieldId = await loadFieldId(fieldKey);
  if (!fieldId) return 0;

  const activityIds = new Set<string>();

  const valueRows = await prisma.activityFieldValue.findMany({
    where: {
      fieldId,
      stringValue: { contains: params.entityId },
      activity: { workspaceId: params.workspaceId },
    },
    select: { stringValue: true, activityId: true },
    take: 5000,
  });

  for (const row of valueRows) {
    const parsed = parseUuidArray(row.stringValue);
    if (parsed.includes(params.entityId)) activityIds.add(row.activityId);
  }

  if (params.entityKind === 'product') {
    const versions = await prisma.productVersion.findMany({
      where: { productEntityId: params.entityId },
      select: { id: true },
    });
    const versionIds = versions.map((v) => v.id);
    if (versionIds.length) {
      const versionFieldId = await loadFieldId('VERSION');
      if (versionFieldId) {
        const versionOr = versionIds.map((id) => ({ stringValue: { contains: id } }));
        const versionRows = await prisma.activityFieldValue.findMany({
          where: {
            fieldId: versionFieldId,
            OR: versionOr,
            activity: { workspaceId: params.workspaceId },
          },
          select: { stringValue: true, activityId: true },
          take: 5000,
        });
        const versionSet = new Set(versionIds);
        for (const row of versionRows) {
          const parsed = parseUuidArray(row.stringValue);
          if (parsed.some((id) => versionSet.has(id))) activityIds.add(row.activityId);
        }
      }
    }
  }

  return activityIds.size;
}
