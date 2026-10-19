export type KnowledgeSortBy = 'updatedAt' | 'createdAt';
export type KnowledgeSortOrder = 'asc' | 'desc';

export type KnowledgeCursor = {
  sortBy: KnowledgeSortBy;
  value: string;
  id: string;
};

export function parseKnowledgeQuery(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (trimmed.length < 2) return '';
  return trimmed.slice(0, 200);
}

export function parseKnowledgeWorkspaceId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const first = raw
    .split(',')
    .map((part) => part.trim())
    .find(Boolean);
  return first ?? null;
}

export function parseKnowledgeSort(raw: unknown): { sortBy: KnowledgeSortBy; sortOrder: KnowledgeSortOrder } {
  if (typeof raw !== 'string' || !raw.trim()) return { sortBy: 'updatedAt', sortOrder: 'desc' };
  const [by, order] = raw.split(':').map((part) => part.trim());
  const sortBy: KnowledgeSortBy = by === 'createdAt' ? 'createdAt' : 'updatedAt';
  const sortOrder: KnowledgeSortOrder = order === 'asc' ? 'asc' : 'desc';
  return { sortBy, sortOrder };
}

export function clampKnowledgePageSize(raw: unknown): number {
  const n = typeof raw === 'string' ? Number(raw) : typeof raw === 'number' ? raw : 20;
  if (!Number.isFinite(n)) return 20;
  return Math.min(Math.max(Math.floor(n), 1), 50);
}

export function decodeKnowledgeCursor(raw: unknown): KnowledgeCursor | null {
  if (typeof raw !== 'string' || !raw) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64').toString('utf8')) as KnowledgeCursor;
    if (parsed?.sortBy !== 'updatedAt' && parsed?.sortBy !== 'createdAt') return null;
    if (typeof parsed.value !== 'string' || typeof parsed.id !== 'string' || !parsed.id) return null;
    if (Number.isNaN(new Date(parsed.value).getTime())) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function encodeKnowledgeCursor(value: KnowledgeCursor): string {
  return Buffer.from(JSON.stringify(value)).toString('base64');
}

export function ilikeContainsPattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
}
