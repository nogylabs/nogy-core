import prisma from '../persistence/prisma.js';

const SOURCE_FIELD_SCHEME = 'DEFAULT: Minimal Field Scheme';
const SOURCE_SCREEN = 'DEFAULT: Generic Screen';

/**
 * NGB-027 follow-up — idempotently align existing Onboarding Desk clones with current DEFAULT templates
 * (labels + planning fields on field scheme and screen). No-op when workspace or globals are missing.
 */
export async function syncOnboardingDeskCatalogParity(): Promise<void> {
  const ws = await prisma.workspace.findUnique({
    where: { slug: 'ONBOARDING' },
    select: { screenSchemeId: true },
  });
  if (!ws?.screenSchemeId) return;

  const screenScheme = await prisma.screenScheme.findUnique({
    where: { id: ws.screenSchemeId },
    select: { id: true, fieldSchemeId: true },
  });
  if (!screenScheme) return;

  const taskAssignment = await prisma.screenAssignment.findFirst({
    where: {
      screenSchemeId: screenScheme.id,
      activityType: { key: 'TASK' },
    },
    select: { screenId: true },
  });
  if (!taskAssignment) return;

  const sourceScheme = await prisma.fieldScheme.findUnique({
    where: { name: SOURCE_FIELD_SCHEME },
    include: {
      fields: {
        include: { field: { select: { id: true } } },
        orderBy: { orderIndex: 'asc' },
      },
    },
  });
  const targetScheme = await prisma.fieldScheme.findUnique({
    where: { id: screenScheme.fieldSchemeId },
    include: { fields: { select: { fieldId: true } } },
  });
  if (!sourceScheme || !targetScheme) return;

  const existingFieldIds = new Set(targetScheme.fields.map((f) => f.fieldId));
  let fieldAdds = 0;
  for (const src of sourceScheme.fields) {
    if (existingFieldIds.has(src.fieldId)) continue;
    await prisma.fieldSchemeField.create({
      data: {
        fieldSchemeId: targetScheme.id,
        fieldId: src.fieldId,
        required: src.required,
        hidden: src.hidden,
        orderIndex: src.orderIndex,
      },
    });
    fieldAdds++;
  }

  const sourceScreen = await prisma.screen.findUnique({
    where: { name: SOURCE_SCREEN },
    include: {
      fields: {
        include: { field: { select: { id: true } } },
        orderBy: { orderIndex: 'asc' },
      },
    },
  });
  const targetScreen = await prisma.screen.findUnique({
    where: { id: taskAssignment.screenId },
    include: { fields: { select: { fieldId: true } } },
  });
  if (!sourceScreen || !targetScreen) return;

  const existingScreenFieldIds = new Set(targetScreen.fields.map((f) => f.fieldId));
  let screenAdds = 0;
  for (const src of sourceScreen.fields) {
    if (existingScreenFieldIds.has(src.fieldId)) continue;
    await prisma.screenField.create({
      data: {
        screenId: targetScreen.id,
        fieldId: src.fieldId,
        orderIndex: src.orderIndex,
        required: src.required,
        isLocked: src.isLocked,
      },
    });
    screenAdds++;
  }

  if (fieldAdds > 0 || screenAdds > 0) {
    console.log(
      `📝 NG-099: synced Onboarding Desk catalog parity (+${fieldAdds} field scheme, +${screenAdds} screen fields)`,
    );
  }
}
