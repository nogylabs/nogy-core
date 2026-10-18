export const activityRowSelect = {
  id: true,
  key: true,
  summary: true,
  description: true,
  createdAt: true,
  updatedAt: true,
  parentId: true,
  parent: { select: { id: true, key: true, summary: true } },
  workspace: { select: { id: true, slug: true, name: true } },
  activityType: { select: { key: true, name: true, icon: true, color: true } },
  currentStatus: { select: { key: true, name: true, color: true, category: true } },
  reporter: { select: { id: true, email: true, fullName: true } },
  assignee: { select: { id: true, email: true, fullName: true } },
} as const;

