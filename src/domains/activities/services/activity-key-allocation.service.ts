import { Prisma } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';

export class ActivityKeyAllocationError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 500) {
    super(message);
    this.name = 'ActivityKeyAllocationError';
    this.statusCode = statusCode;
  }
}

type Tx = Prisma.TransactionClient;

/** Max numeric suffix among all Activity.key matching `^${slug}-[0-9]+$` (global). */
export async function globalMaxActivityKeySuffix(tx: Tx, workspaceSlug: string): Promise<bigint> {
  // Cast start position to int — Prisma may bind JS number as bigint; PG substring needs int (NGB-069).
  const startPos = workspaceSlug.length + 2;
  const pattern = `^${workspaceSlug}-[0-9]+$`;
  const rows = await tx.$queryRaw<Array<{ max: bigint | null }>>`
    SELECT MAX(
      CAST(substring(a."key" FROM ${startPos}::integer) AS BIGINT)
    ) AS max
    FROM "Activity" a
    WHERE a."key" ~ ${pattern}
  `;
  return rows[0]?.max ?? 0n;
}

/** Eager counter for a brand-new empty workspace. */
export async function createWorkspaceActivityCounter(tx: Tx, workspaceId: string): Promise<void> {
  await tx.workspaceActivityCounter.create({
    data: { workspaceId, lastNumber: 0n },
  });
}

/**
 * NG-734-B1 / NGB-069 — ensure counter exists before minting.
 * If missing, insert with floor = global max for current slug (never blind 0 over existing keys).
 */
export async function ensureWorkspaceActivityCounter(
  tx: Tx,
  workspaceId: string,
  workspaceSlug: string,
): Promise<void> {
  const existing = await tx.workspaceActivityCounter.findUnique({
    where: { workspaceId },
    select: { workspaceId: true },
  });
  if (existing) return;
  const globalMax = await globalMaxActivityKeySuffix(tx, workspaceSlug);
  await tx.workspaceActivityCounter.create({
    data: { workspaceId, lastNumber: globalMax },
  });
}

/** Repair all workspaces missing a counter (warm/cold bootstrap). */
export async function repairMissingWorkspaceActivityCounters(
  client: typeof prisma = prisma,
): Promise<number> {
  const missing = await client.$queryRaw<Array<{ id: string; slug: string }>>`
    SELECT w."id", w."slug"
    FROM "Workspace" w
    LEFT JOIN "WorkspaceActivityCounter" c ON c."workspaceId" = w."id"
    WHERE c."workspaceId" IS NULL
  `;
  for (const row of missing) {
    await ensureWorkspaceActivityCounter(client as unknown as Tx, row.id, row.slug);
  }
  if (missing.length > 0) {
    console.log(
      `[setup] NG-734-B1: repaired ${missing.length} missing WorkspaceActivityCounter row(s)`,
    );
  }
  return missing.length;
}

/**
 * After workspace slug change: floor lastNumber at global max for the new slug
 * so minting `${newSlug}-${n}` cannot collide with leftover global keys.
 */
export async function resyncCounterAfterSlugChange(
  tx: Tx,
  workspaceId: string,
  newSlug: string,
): Promise<void> {
  const globalMax = await globalMaxActivityKeySuffix(tx, newSlug);
  const existing = await tx.workspaceActivityCounter.findUnique({
    where: { workspaceId },
    select: { lastNumber: true },
  });
  if (!existing) {
    await tx.workspaceActivityCounter.create({
      data: { workspaceId, lastNumber: globalMax },
    });
    return;
  }
  const next = existing.lastNumber > globalMax ? existing.lastNumber : globalMax;
  if (next !== existing.lastNumber) {
    await tx.workspaceActivityCounter.update({
      where: { workspaceId },
      data: { lastNumber: next },
    });
  }
}

/**
 * NG-761 — rewrite `Activity.key` prefixes when workspace slug changes.
 * Two-phase (temp → final) so unique constraints never collide mid-batch.
 * Returns number of rows rewritten.
 */
export async function rewriteActivityKeysForSlugChange(
  tx: Tx,
  workspaceId: string,
  oldSlug: string,
  newSlug: string,
): Promise<number> {
  if (oldSlug === newSlug) return 0;

  const pattern = `^${oldSlug}-[0-9]+$`;
  const rows = await tx.$queryRaw<Array<{ id: string; key: string }>>`
    SELECT a."id", a."key"
    FROM "Activity" a
    WHERE a."workspaceId" = ${workspaceId}
      AND a."key" ~ ${pattern}
  `;

  if (rows.length === 0) return 0;

  const prefixLen = oldSlug.length + 1; // "SEA-"
  const mapped = rows.map((row) => ({
    id: row.id,
    finalKey: `${newSlug}-${row.key.slice(prefixLen)}`,
  }));

  for (const row of mapped) {
    const conflict = await tx.activity.findFirst({
      where: { key: row.finalKey, NOT: { id: row.id } },
      select: { id: true },
    });
    if (conflict) {
      throw new ActivityKeyAllocationError(
        `Cannot rename key: activity key ${row.finalKey} already exists`,
        409,
      );
    }
  }

  for (const row of mapped) {
    await tx.activity.update({
      where: { id: row.id },
      data: { key: `__REKEY__${row.id.replace(/-/g, '')}` },
    });
  }

  for (const row of mapped) {
    await tx.activity.update({
      where: { id: row.id },
      data: { key: row.finalKey },
    });
  }

  return mapped.length;
}

/**
 * Atomically reserve the next activity key for a workspace (NG-734-P9).
 * Must run inside a Prisma interactive transaction that also inserts the activity.
 * Fail-closed if the counter row is missing after ensure (do not init to 0 for populated workspaces).
 */
export async function allocateNextActivityKey(
  tx: Tx,
  workspaceSlug: string,
  workspaceId: string,
): Promise<string> {
  await ensureWorkspaceActivityCounter(tx, workspaceId, workspaceSlug);
  const updated = await tx.$queryRaw<Array<{ lastNumber: bigint }>>`
    UPDATE "WorkspaceActivityCounter"
    SET "lastNumber" = "lastNumber" + 1,
        "updatedAt" = CURRENT_TIMESTAMP
    WHERE "workspaceId" = ${workspaceId}
    RETURNING "lastNumber"
  `;

  if (!updated.length) {
    throw new ActivityKeyAllocationError(
      'WorkspaceActivityCounter missing — apply migrations before creating activities',
      503,
    );
  }

  const n = updated[0].lastNumber;
  return `${workspaceSlug}-${n.toString()}`;
}
