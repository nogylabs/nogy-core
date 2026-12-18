import type { Prisma } from '@prisma/client';

export async function cloneFieldScheme(
  prisma: Prisma.TransactionClient,
  sourceSchemeName: string,
  workspaceKey: string
): Promise<string> {
  console.log(`  → Cloning Field Scheme: ${sourceSchemeName}`);

  const source = await prisma.fieldScheme.findUnique({
    where: { name: sourceSchemeName },
    include: {
      fields: {
        include: {
          field: true
        }
      }
    }
  });

  if (!source) {
    throw new Error(`Source Field Scheme not found: ${sourceSchemeName}`);
  }

  const newName = `${workspaceKey}: ${source.name.replace('DEFAULT: ', '')}`;

  const cloned = await prisma.fieldScheme.create({
    data: {
      name: newName,
      description: source.description
    }
  });

  for (const fieldAssignment of source.fields) {
    await prisma.fieldSchemeField.create({
      data: {
        fieldSchemeId: cloned.id,
        fieldId: fieldAssignment.fieldId,
        required: fieldAssignment.required,
        hidden: fieldAssignment.hidden,
        orderIndex: fieldAssignment.orderIndex
      }
    });
  }

  console.log(`  ✓ Cloned Field Scheme: ${newName}`);
  return cloned.id;
}
