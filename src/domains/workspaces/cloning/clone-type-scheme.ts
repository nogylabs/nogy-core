import type { Prisma } from '@prisma/client';

export async function cloneActivityTypeScheme(
  prisma: Prisma.TransactionClient,
  sourceSchemeName: string,
  workspaceKey: string
): Promise<string> {
  console.log(`  → Cloning Activity Type Scheme: ${sourceSchemeName}`);

  const source = await prisma.activityTypeScheme.findUnique({
    where: { name: sourceSchemeName },
    include: {
      levels: {
        include: {
          assignments: {
            include: {
              type: true
            }
          }
        }
      }
    }
  });

  if (!source) {
    throw new Error(`Source Activity Type Scheme not found: ${sourceSchemeName}`);
  }

  const newName = `${workspaceKey}: ${source.name.replace('DEFAULT: ', '')}`;

  const cloned = await prisma.activityTypeScheme.create({
    data: {
      name: newName,
      description: source.description,
      maxLevels: source.maxLevels,
      isDefault: false
    }
  });

  for (const level of source.levels) {
    const clonedLevel = await prisma.activityTypeSchemeLevel.create({
      data: {
        schemeId: cloned.id,
        level: level.level
      }
    });

    for (const assignment of level.assignments) {
      await prisma.activityTypeSchemeAssignment.create({
        data: {
          schemeLevelId: clonedLevel.id,
          typeId: assignment.typeId,
          orderIndex: assignment.orderIndex
        }
      });
    }
  }

  console.log(`  ✓ Cloned Activity Type Scheme: ${newName}`);
  return cloned.id;
}
