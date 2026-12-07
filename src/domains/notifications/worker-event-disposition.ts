const SPRINT_NOTIFICATION_TYPES = new Set([
  'SPRINT_STARTED',
  'SPRINT_COMPLETED',
  'SPRINT_ACTIVITY_ADDED_TO_SPRINT',
  'SPRINT_ACTIVITY_REMOVED_FROM_SPRINT',
]);

export function workerHandlesDomainEventType(type: string): boolean {
  return (
    type === 'NOTIFICATION_PIPELINE_TEST' ||
    type === 'BOARD_SHARED_WITH_USER' ||
    type === 'FORM_SUBMISSION_CONFIRMATION' ||
    type === 'TAG_ACTIVITY_REFERENCE' ||
    type === 'USER_MENTIONED' ||
    type.startsWith('WORKSPACE_') ||
    type.startsWith('ACTIVITY_') ||
    SPRINT_NOTIFICATION_TYPES.has(type)
  );
}

export function unhandledEventDispatchError(type: string): string {
  return `Unhandled event type: ${type}`;
}

export type BatchItem = { type: string };

/** One worker tick: the oldest `batchSize` rows are examined. Unknown types leave the queue. */
export function settlePendingBatch<T extends BatchItem>(pending: T[], batchSize: number): {
  unhandled: T[];
  handled: T[];
  remaining: T[];
} {
  const examined = pending.slice(0, batchSize);
  const remaining = pending.slice(batchSize);
  const unhandled: T[] = [];
  const handled: T[] = [];
  for (const item of examined) {
    if (workerHandlesDomainEventType(item.type)) handled.push(item);
    else unhandled.push(item);
  }
  return { unhandled, handled, remaining };
}
