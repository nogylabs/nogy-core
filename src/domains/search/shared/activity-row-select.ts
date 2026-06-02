export const activityRowSelect = {
  id: true,
  key: true,
  summary: true,
  updatedAt: true,
  startDate: true,
  dueDate: true,
  completedAt: true,
  tags: true,
  workspace: { select: { id: true, slug: true, name: true } },
  activityType: { select: { key: true, name: true, icon: true, color: true } },
  currentStatus: { select: { key: true, name: true, color: true, category: true } },
  reporter: { select: { id: true, email: true, fullName: true } },
  assignee: { select: { id: true, email: true, fullName: true } },
  priorityOption: { select: { id: true, key: true, name: true, color: true } },
} as const;

