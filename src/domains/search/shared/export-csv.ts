/**
 * NG-095: shared CSV serialization for selection-only activity exports.
 */
export type ActivityExportRow = {
  id: string;
  key: string;
  summary: string;
  updatedAt: Date;
  workspace?: { slug: string; name: string } | null;
  activityType: { name: string };
  currentStatus: { name: string };
  reporter: { email: string | null; fullName: string | null };
  assignee: { email: string | null; fullName: string | null } | null;
};

export function activitiesToCsv(activities: ActivityExportRow[], includeWorkspace: boolean): string {
  const headers = includeWorkspace
    ? ['Workspace', 'Key', 'Summary', 'Type', 'Status', 'Reporter', 'Assignee', 'Updated']
    : ['Key', 'Summary', 'Type', 'Status', 'Reporter', 'Assignee', 'Updated'];
  const rows = activities.map((a) => {
    const ws = a.workspace ? `${a.workspace.slug} — ${a.workspace.name}` : '';
    const base = [
      ...(includeWorkspace ? [ws] : []),
      a.key,
      a.summary,
      a.activityType.name,
      a.currentStatus.name,
      a.reporter.fullName || a.reporter.email,
      a.assignee ? a.assignee.fullName || a.assignee.email : 'Unassigned',
      a.updatedAt.toISOString(),
    ];
    return base;
  });
  return [
    headers.join(','),
    ...rows.map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')),
  ].join('\n');
}

export function normalizeExportIds(body: unknown): string[] | null {
  if (!body || typeof body !== 'object') return null;
  const ids = (body as { ids?: unknown }).ids;
  if (!Array.isArray(ids)) return null;
  const out = [...new Set(ids.map((x) => String(x).trim()).filter(Boolean))];
  return out.length ? out : null;
}
