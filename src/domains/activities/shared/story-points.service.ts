import prisma from '../../../platform/persistence/prisma.js';

export const STORY_POINTS_FIELD_KEY = 'STORY_POINTS';

export async function getStoryPointsFieldId(): Promise<string | null> {
  const field = await prisma.fieldDefinition.findUnique({
    where: { key: STORY_POINTS_FIELD_KEY },
    select: { id: true },
  });
  return field?.id ?? null;
}

export async function getStoryPointsForActivity(activityId: string): Promise<number> {
  const map = await getStoryPointsForActivities([activityId]);
  return map.get(activityId) ?? 0;
}

export async function getStoryPointsForActivities(activityIds: string[]): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  if (activityIds.length === 0) return result;

  const fieldId = await getStoryPointsFieldId();
  if (!fieldId) return result;

  const rows = await prisma.activityFieldValue.findMany({
    where: { activityId: { in: activityIds }, fieldId },
    select: { activityId: true, numberValue: true },
  });

  for (const row of rows) {
    if (row.numberValue != null && Number.isFinite(row.numberValue)) {
      result.set(row.activityId, row.numberValue);
    }
  }
  return result;
}
