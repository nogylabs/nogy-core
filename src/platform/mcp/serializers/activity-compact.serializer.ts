type ActivityCompactInput = {
  id: string;
  key: string;
  summary: string;
  workspaceId: string;
  parentId: string | null;
  activityType: { key: string };
  currentStatus: { key: string; name: string };
};

export type ActivityCompactSummary = {
  id: string;
  key: string;
  summary: string;
  activityTypeKey: string;
  status: string;
  parentId: string | null;
  workspaceId: string;
  url: string;
};

export function toActivityCompactSummary(row: ActivityCompactInput): ActivityCompactSummary {
  return {
    id: row.id,
    key: row.key,
    summary: row.summary,
    activityTypeKey: row.activityType.key,
    status: row.currentStatus.key,
    parentId: row.parentId,
    workspaceId: row.workspaceId,
    url: `/workspaces/${row.workspaceId}/activities/${row.key}`,
  };
}

export const activityCompactSelect = {
  id: true,
  key: true,
  summary: true,
  workspaceId: true,
  parentId: true,
  activityType: { select: { key: true } },
  currentStatus: { select: { key: true, name: true } },
} as const;
