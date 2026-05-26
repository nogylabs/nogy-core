import prisma from '../../../platform/persistence/prisma.js';
import { buildSettingsCopyName } from '../../../shared/utils/settings-copy-suffix.js';

export async function cloneActivityTypeSchemeById(
  sourceSchemeId: string,
): Promise<{ id: string; name: string }> {
  const source = await prisma.activityTypeScheme.findUnique({
    where: { id: sourceSchemeId },
    include: {
      levels: {
        include: {
          assignments: true,
        },
        orderBy: { level: 'asc' },
      },
    },
  });

  if (!source) {
    throw new Error('Activity type scheme not found');
  }

  const clonedName = buildSettingsCopyName(source.name);

  const cloned = await prisma.activityTypeScheme.create({
    data: {
      name: clonedName,
      description: source.description,
      maxLevels: source.maxLevels,
      isDefault: false,
    },
  });

  for (const level of source.levels) {
    const clonedLevel = await prisma.activityTypeSchemeLevel.create({
      data: {
        schemeId: cloned.id,
        level: level.level,
      },
    });

    for (const assignment of level.assignments) {
      await prisma.activityTypeSchemeAssignment.create({
        data: {
          schemeLevelId: clonedLevel.id,
          typeId: assignment.typeId,
          orderIndex: assignment.orderIndex,
        },
      });
    }
  }

  return { id: cloned.id, name: clonedName };
}
