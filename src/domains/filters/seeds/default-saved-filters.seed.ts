import prisma from '../../../platform/persistence/prisma.js';
import {
  canonicalUrlFromQueryJson,
  type SavedFilterQueryV1,
} from '../shared/saved-filter-query-v1.js';

const SYSTEM_FILTERS: Array<{ slug: string; name: string; description: string; queryJson: SavedFilterQueryV1 }> = [
  {
    slug: 'system-assigned-to-me',
    name: 'Assigned to Me',
    description: 'All activities assigned to you',
    queryJson: { version: 1, assigneeIds: ['currentUser'] },
  },
  {
    slug: 'system-my-open-work',
    name: 'My Open Work',
    description: 'Activities assigned to you that are not completed',
    queryJson: { version: 1, assigneeIds: ['currentUser'], openOnly: true },
  },
  {
    slug: 'system-my-open-requests',
    name: 'My Open Requests',
    description: 'Activities you reported that are not completed',
    queryJson: { version: 1, reporterIds: ['currentUser'], openOnly: true },
  },
  {
    slug: 'system-reported-by-me',
    name: 'Reported by Me',
    description: 'All activities you reported',
    queryJson: { version: 1, reporterIds: ['currentUser'] },
  },
  {
    slug: 'system-recently-updated',
    name: 'Recently Updated',
    description: 'All activities sorted by most recently updated',
    queryJson: { version: 1, sort: { field: 'updatedAt', direction: 'desc' } },
  },
  {
    slug: 'system-done-by-me',
    name: 'Done by Me',
    description: 'Completed activities assigned to you',
    queryJson: { version: 1, assigneeIds: ['currentUser'], statusCategories: ['DONE'] },
  },
];

export async function seedDefaultSavedFilters(): Promise<void> {
  const admin = await prisma.user.findFirst({
    where: { globalRole: 'SYSTEM_ADMIN', lifecycleStatus: 'ACTIVE' },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });

  if (!admin) {
    console.log('[seed] seedDefaultSavedFilters skipped — no SYSTEM_ADMIN user');
    return;
  }

  for (const filter of SYSTEM_FILTERS) {
    const canonicalUrl = canonicalUrlFromQueryJson(filter.queryJson);
    await prisma.savedFilter.upsert({
      where: { slug: filter.slug },
      create: {
        ownerUserId: admin.id,
        name: filter.name,
        slug: filter.slug,
        description: filter.description,
        visibility: 'ALL_USERS',
        queryJson: filter.queryJson,
        canonicalUrl,
      },
      update: {
        name: filter.name,
        description: filter.description,
        visibility: 'ALL_USERS',
        queryJson: filter.queryJson,
        canonicalUrl,
      },
    });
  }

  console.log('[seed] Default saved filters upserted');
}
