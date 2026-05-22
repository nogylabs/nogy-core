import prisma from '../../../platform/persistence/prisma.js';
import {
  createColumnWithMappings,
  ensurePlaceholderKanbanColumnsIfEmpty,
  getWorkspaceStatuses,
} from './board-default-kanban-columns.js';

export type StatusColorBucket = 'gray' | 'blue' | 'purple' | 'red' | 'green';

/** Maps ActivityStatus.color (semantic name or hex) to board column buckets — NG-500. */
export function statusColorToBucket(color: string | null | undefined): StatusColorBucket | null {
  if (!color || !String(color).trim()) return null;
  const c = String(color).trim().toLowerCase();
  if (c === 'gray' || c === 'grey' || c === 'slate' || c === '#64748b' || c.startsWith('#64748')) return 'gray';
  if (c === 'blue' || c === 'cyan' || c === '#3b82f6' || c.startsWith('#3b82f')) return 'blue';
  if (c === 'purple' || c === 'violet' || c === '#a855f7' || c.startsWith('#a855f')) return 'purple';
  if (c === 'red' || c === '#ef4444' || c.startsWith('#ef444')) return 'red';
  if (c === 'green' || c === '#22c55e' || c.startsWith('#22c55')) return 'green';
  return null;
}

type ColumnDef = {
  name: string;
  bucket: StatusColorBucket;
  color?: string | null;
};

function bucketDefaultColor(bucket: StatusColorBucket): string {
  switch (bucket) {
    case 'gray':
      return '#E4E7EC';
    case 'blue':
      return '#BFDBFE';
    case 'purple':
      return '#E9D5FF';
    case 'red':
      return '#FECACA';
    case 'green':
      return '#D5E8D4';
    default:
      return '#E4E7EC';
  }
}

const SCRUM_COLUMN_DEFS: ColumnDef[] = [
  { name: 'To Do', bucket: 'gray', color: '#E4E7EC' },
  { name: 'In Progress', bucket: 'blue', color: '#BFDBFE' },
  { name: 'In Review', bucket: 'purple', color: '#E9D5FF' },
  { name: 'Done', bucket: 'green', color: '#D5E8D4' },
];

const KANBAN_COLUMN_DEFS: ColumnDef[] = [
  { name: 'To Do', bucket: 'gray', color: '#E4E7EC' },
  { name: 'In Progress', bucket: 'blue', color: '#BFDBFE' },
  { name: 'In Review', bucket: 'purple', color: '#E9D5FF' },
  { name: 'Blocked', bucket: 'red', color: '#FECACA' },
  { name: 'Done', bucket: 'green', color: '#D5E8D4' },
];

/**
 * Default columns for new KANBAN / SCRUM boards: map workspace statuses by ActivityStatus.color bucket.
 * Columns with no matching statuses are still created but left without mappings.
 */
export async function createDefaultBoardColumnsByStatusColor(
  boardId: string,
  workspaceId: string,
  boardType: 'KANBAN' | 'SCRUM'
): Promise<void> {
  const statusIds = await getWorkspaceStatuses(workspaceId);
  if (statusIds.length === 0) {
    await ensurePlaceholderKanbanColumnsIfEmpty(boardId, boardType);
    return;
  }

  const statuses = await prisma.activityStatus.findMany({
    where: { id: { in: statusIds } },
  });

  const byBucket = new Map<StatusColorBucket, string[]>();
  for (const st of statuses) {
    const bucket = statusColorToBucket(st.color);
    if (!bucket) continue;
    const list = byBucket.get(bucket) ?? [];
    if (!list.includes(st.id)) list.push(st.id);
    byBucket.set(bucket, list);
  }

  const defs = boardType === 'SCRUM' ? SCRUM_COLUMN_DEFS : KANBAN_COLUMN_DEFS;
  let order = 0;
  for (const def of defs) {
    const statusIdsForCol = byBucket.get(def.bucket) ?? [];
    await createColumnWithMappings(boardId, {
      name: def.name,
      orderIndex: order++,
      statusIds: statusIdsForCol,
      color: def.color ?? bucketDefaultColor(def.bucket),
    });
  }
}

/** @deprecated Use {@link createDefaultBoardColumnsByStatusColor} — kept as alias for KANBAN callers during NG-500. */
export async function createDefaultKanbanColumns(boardId: string, workspaceId: string): Promise<void> {
  await createDefaultBoardColumnsByStatusColor(boardId, workspaceId, 'KANBAN');
}
