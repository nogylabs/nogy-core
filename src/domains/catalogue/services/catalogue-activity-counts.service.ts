import prisma from '../../../platform/persistence/prisma.js';

/**
 * NG-759-P5/P8 — permission-safe activity counts for catalogue entities.
 * Values are JSON arrays of catalogue UUIDs in ActivityFieldValue.stringValue
 * for PRODUCT / SERVICE / COMPONENT / VERSION (explicit association only — Q26).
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
  const field = await prisma.fieldDefinition.findUnique({
    where: { key: fieldKey },
    select: { id: true },
  });
  if (!field) {
    return {
      ...base,
      bindingReady: true,
      counts: { total: 0, open: 0, completed: 0 },
      recent: [],
      note: `Field ${fieldKey} not seeded yet`,
    };
  }

  const needle = params.entityId;
  const valueRows = await prisma.activityFieldValue.findMany({
    where: {
      fieldId: field.id,
      stringValue: { contains: needle },
    },
    select: {
      stringValue: true,
      activity: {
        select: {
          id: true,
          key: true,
          summary: true,
          workspaceId: true,
          updatedAt: true,
          currentStatus: { select: { key: true, category: true } },
        },
      },
    },
    take: 500,
    orderBy: { updatedAt: 'desc' },
  });

  const matched = valueRows.filter((row) => {
    try {
      const parsed = JSON.parse(row.stringValue || '[]');
      return Array.isArray(parsed) && parsed.map(String).includes(needle);
    } catch {
      return false;
    }
  });

  let open = 0;
  let completed = 0;
  for (const row of matched) {
    if (row.activity.currentStatus?.category === 'DONE') completed += 1;
    else open += 1;
  }

  // Enough rows for client All/Open/Completed tabs (show 5 after filter).
  const recent = matched.slice(0, 40).map((row) => ({
    id: row.activity.id,
    key: row.activity.key,
    summary: row.activity.summary,
    statusKey: row.activity.currentStatus?.key || '',
    statusCategory: row.activity.currentStatus?.category || '',
    workspaceId: row.activity.workspaceId,
    updatedAt: row.activity.updatedAt.toISOString(),
  }));

  return {
    ...base,
    bindingReady: true,
    counts: { total: matched.length, open, completed },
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
  const field = await prisma.fieldDefinition.findUnique({
    where: { key: fieldKey },
    select: { id: true },
  });
  if (!field) {
    for (const id of params.entityIds) {
      out.set(id, { total: 0, open: 0, completed: 0, bindingReady: false });
    }
    return out;
  }

  const idSet = new Set(params.entityIds);
  const orContains = params.entityIds.map((id) => ({ stringValue: { contains: id } }));
  const valueRows = await prisma.activityFieldValue.findMany({
    where: {
      fieldId: field.id,
      OR: orContains,
    },
    select: {
      stringValue: true,
      activity: {
        select: {
          currentStatus: { select: { category: true } },
        },
      },
    },
    take: 5000,
  });

  const tallies = new Map<string, { total: number; open: number; completed: number }>();
  for (const id of params.entityIds) tallies.set(id, { total: 0, open: 0, completed: 0 });

  for (const row of valueRows) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(row.stringValue || '[]');
    } catch {
      continue;
    }
    if (!Array.isArray(parsed)) continue;
    const matchedIds = [...new Set(parsed.map(String).filter((id) => idSet.has(id)))];
    if (!matchedIds.length) continue;
    const done = row.activity.currentStatus?.category === 'DONE';
    for (const id of matchedIds) {
      const t = tallies.get(id)!;
      t.total += 1;
      if (done) t.completed += 1;
      else t.open += 1;
    }
  }

  for (const [id, t] of tallies) {
    out.set(id, { ...t, bindingReady: true });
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
  const field = await prisma.fieldDefinition.findUnique({
    where: { key: fieldKey },
    select: { id: true },
  });
  if (!field) return 0;

  const valueRows = await prisma.activityFieldValue.findMany({
    where: {
      fieldId: field.id,
      stringValue: { contains: params.entityId },
      activity: { workspaceId: params.workspaceId },
    },
    select: { stringValue: true },
    take: 5000,
  });

  let total = 0;
  for (const row of valueRows) {
    try {
      const parsed = JSON.parse(row.stringValue || '[]');
      if (Array.isArray(parsed) && parsed.map(String).includes(params.entityId)) total += 1;
    } catch {
      /* ignore */
    }
  }
  return total;
}
