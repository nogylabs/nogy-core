/** NG-702 Q702.2 — fields that may emit ACTIVITY_UPDATED */

const ALLOWLIST = new Set([
  'assigneeId',
  'priorityOptionId',
  'tags',
  'activityTypeId',
  'currentStatusId',
  'parentId',
]);

export function getAllowlistedActivityFieldChanges(changedFields: string[]): string[] {
  return changedFields.filter((f) => ALLOWLIST.has(f));
}

export function hasAllowlistedActivityFieldChange(changedFields: string[]): boolean {
  return getAllowlistedActivityFieldChanges(changedFields).length > 0;
}
