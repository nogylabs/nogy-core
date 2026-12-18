import type { Prisma } from '@prisma/client';

export async function cloneScreens(
  prisma: Prisma.TransactionClient,
  sourceScreenSchemeName: string,
  workspaceKey: string
): Promise<Map<string, string>> {
  console.log(`  → Finding screens to clone from: ${sourceScreenSchemeName}`);

  const sourceScheme = await prisma.screenScheme.findUnique({
    where: { name: sourceScreenSchemeName },
    include: {
      assignments: {
        include: {
          screen: {
            include: {
              fields: {
                include: {
                  field: true,
                  layoutSettings: true
                }
              }
            }
          }
        }
      }
    }
  });

  if (!sourceScheme) {
    throw new Error(`Source Screen Scheme not found: ${sourceScreenSchemeName}`);
  }

  const screenMap = new Map<string, string>();
  const uniqueScreens = new Map();

  for (const assignment of sourceScheme.assignments) {
    if (!uniqueScreens.has(assignment.screen.id)) {
      uniqueScreens.set(assignment.screen.id, assignment.screen);
    }
  }

  console.log(`  → Cloning ${uniqueScreens.size} unique screen(s)`);

  for (const [screenId, screen] of uniqueScreens) {
    const newName = `${workspaceKey}: ${screen.name.replace('DEFAULT: ', '')}`;

    const clonedScreen = await prisma.screen.create({
      data: {
        name: newName,
        screenType: screen.screenType,
        description: screen.description
      }
    });

    screenMap.set(screenId, clonedScreen.id);

    for (const screenField of screen.fields) {
      const clonedField = await prisma.screenField.create({
        data: {
          screenId: clonedScreen.id,
          fieldId: screenField.fieldId,
          orderIndex: screenField.orderIndex,
          required: screenField.required,
          isLocked: screenField.isLocked
        }
      });

      if (screenField.layoutSettings) {
        await prisma.screenFieldLayoutSettings.create({
          data: {
            screenFieldId: clonedField.id,
            creationDefaultValue: screenField.layoutSettings.creationDefaultValue,
            creationRequiredTo: screenField.layoutSettings.creationRequiredTo,
            creationHideTo: screenField.layoutSettings.creationHideTo,
            viewHideTo: screenField.layoutSettings.viewHideTo,
            viewEditableBy: screenField.layoutSettings.viewEditableBy
          }
        });
      }
    }

    console.log(`  ✓ Cloned screen: ${newName}`);
  }

  return screenMap;
}

export async function cloneScreenScheme(
  prisma: Prisma.TransactionClient,
  sourceSchemeName: string,
  workspaceKey: string,
  activityTypeSchemeId: string,
  fieldSchemeId: string,
  screenMap: Map<string, string>
): Promise<string> {
  console.log(`  → Cloning Screen Scheme: ${sourceSchemeName}`);

  const source = await prisma.screenScheme.findUnique({
    where: { name: sourceSchemeName },
    include: {
      assignments: true
    }
  });

  if (!source) {
    throw new Error(`Source Screen Scheme not found: ${sourceSchemeName}`);
  }

  const newName = `${workspaceKey}: ${source.name.replace('DEFAULT: ', '')}`;

  const cloned = await prisma.screenScheme.create({
    data: {
      name: newName,
      description: source.description,
      activityTypeSchemeId,
      fieldSchemeId
    }
  });

  for (const assignment of source.assignments) {
    const newScreenId = screenMap.get(assignment.screenId);
    if (!newScreenId) {
      console.warn(`  ⚠️  Screen ${assignment.screenId} not found in cloned screens map`);
      throw new Error('Incomplete workspace template mapping');
    }

    await prisma.screenAssignment.create({
      data: {
        screenSchemeId: cloned.id,
        activityTypeId: assignment.activityTypeId,
        screenId: newScreenId
      }
    });
  }

  console.log(`  ✓ Cloned Screen Scheme: ${newName}`);
  return cloned.id;
}
