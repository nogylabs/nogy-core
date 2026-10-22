import prisma from '../../../platform/persistence/prisma.js';

export type ActivityCardPriority = {
  key: string;
  label: string;
  color: string | null;
};

function toIso(value: Date | string | null | undefined): string | null | undefined {
  if (value == null) return value;
  return value instanceof Date ? value.toISOString() : value;
}

export async function loadActivityPriorityByIds(activityIds: string[]): Promise<Map<string, ActivityCardPriority | null>> {
  const ids = [...new Set(activityIds.filter(Boolean))];
  const priorities = new Map<string, ActivityCardPriority | null>();
  ids.forEach((id) => priorities.set(id, null));
  if (ids.length === 0) return priorities;

  const rows = await prisma.activityFieldValue.findMany({
    where: {
      activityId: { in: ids },
      field: { key: 'PRIORITY' },
    },
    select: {
      activityId: true,
      option: {
        select: {
          key: true,
          label: true,
          color: true,
        },
      },
    },
  });

  rows.forEach((row) => {
    priorities.set(
      row.activityId,
      row.option
        ? {
            key: row.option.key,
            label: row.option.label,
            color: row.option.color,
          }
        : null,
    );
  });
  return priorities;
}

export async function enrichActivityCardMetadata<
  T extends {
    id: string;
    createdAt?: Date | string | null;
    updatedAt?: Date | string | null;
    lastActivityAt?: Date | string | null;
  },
>(
  rows: T[],
): Promise<
  Array<T & { priority: ActivityCardPriority | null; createdAt?: string | null; updatedAt?: string | null; lastActivityAt?: string | null }>
> {
  const priorities = await loadActivityPriorityByIds(rows.map((row) => row.id));
  return rows.map((row) => ({
    ...row,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
    lastActivityAt: toIso(row.lastActivityAt),
    priority: priorities.get(row.id) ?? null,
  }));
}
