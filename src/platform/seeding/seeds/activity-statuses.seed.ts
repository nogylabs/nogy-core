import prisma from '../../persistence/prisma.js';

const defaultStatuses = [
  // Basic workflow statuses
  {
    key: 'TODO',
    name: 'To Do',
    category: 'TODO' as const,
    color: 'gray',
    defaultDescription: 'Work planned but not started.',
  },
  {
    key: 'OPEN',
    name: 'Open',
    category: 'TODO' as const,
    color: 'gray',
    defaultDescription: 'Newly created item awaiting triage or action.',
  },
  {
    key: 'IN_PROGRESS',
    name: 'In Progress',
    category: 'IN_PROGRESS' as const,
    color: 'blue',
    defaultDescription: 'Work is actively being worked on.',
  },
  {
    key: 'IN_REVIEW',
    name: 'In Review',
    category: 'IN_PROGRESS' as const,
    color: 'blue',
    defaultDescription: 'Work is under review, validation, or approval.',
  },
  {
    key: 'BLOCKED',
    name: 'Blocked',
    category: 'BLOCKED' as const,
    color: 'red',
    defaultDescription: 'Progress cannot continue due to a blocker or dependency.',
  },
  {
    key: 'WAITING',
    name: 'Waiting',
    category: 'WAITING' as const,
    color: 'purple',
    defaultDescription: 'Work is paused pending an external response or event.',
  },
  {
    key: 'WAITING_FOR_CUSTOMER',
    name: 'Waiting for Customer',
    category: 'WAITING' as const,
    color: 'purple',
    defaultDescription: 'Awaiting information, confirmation, or action from the customer.',
  },
  {
    key: 'ON_HOLD',
    name: 'On Hold',
    category: 'BLOCKED' as const,
    color: 'red',
    defaultDescription: 'Work is intentionally paused and not currently progressing.',
  },
  {
    key: 'REOPENED',
    name: 'Reopened',
    category: 'IN_PROGRESS' as const,
    color: 'blue',
    defaultDescription: 'Previously completed work that requires further action.',
  },
  {
    key: 'RESOLVED',
    name: 'Resolved',
    category: 'DONE' as const,
    color: 'green',
    defaultDescription:
      'A solution has been applied and is awaiting final confirmation or verification.',
  },
  {
    key: 'COMPLETED',
    name: 'Completed',
    category: 'DONE' as const,
    color: 'green',
    defaultDescription: 'All planned work has been finished successfully.',
  },
  {
    key: 'CLOSED',
    name: 'Closed',
    category: 'DONE' as const,
    color: 'green',
    defaultDescription: 'Work is fully completed and no further changes are expected.',
  },
  {
    key: 'CANCELLED',
    name: 'Cancelled',
    category: 'DONE' as const,
    color: 'green',
    defaultDescription: 'Work has been stopped and will not be completed.',
  },
  {
    key: 'DONE',
    name: 'Done',
    category: 'DONE' as const,
    color: 'green',
    defaultDescription: 'Work has been completed.',
  },
];

export async function seedActivityStatuses() {
  console.log('Seeding default Activity Statuses...');

  for (const status of defaultStatuses) {
    await prisma.activityStatus.upsert({
      where: { key: status.key },
      create: status,
      // Enforce canonical mapping for new and existing instances.
      update: {
        name: status.name,
        category: status.category,
        color: status.color,
        defaultDescription: status.defaultDescription,
      },
    });
    console.log(`✓ Created/verified status: ${status.name} (${status.key})`);
  }

  console.log('Activity Statuses seeding completed.');
}
