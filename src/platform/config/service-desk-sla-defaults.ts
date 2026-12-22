import type { Prisma } from '@prisma/client';

const suggestions = [
  { key: 'NSM_FIRST_RESPONSE', name: 'Time to first response', goal: 'FIRST_RESPONSE', minutes: 240 },
  { key: 'NSM_RESOLUTION', name: 'Time to resolution', goal: 'RESOLUTION', minutes: 1440 },
];

export async function provisionServiceGoals(tx: Prisma.TransactionClient, workspaceId: string, portal?: { id: string; actorId: string }) {
  const workspace = await tx.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: {
    slug: true, screenScheme: { include: { fieldScheme: true, assignments: { include: { activityType: true, screen: true } } } },
  } });
  const scheme = workspace.screenScheme;
  for (const [index, suggestion] of suggestions.entries()) {
    const field = await tx.fieldDefinition.upsert({ where: { key: suggestion.key }, update: {},
      create: { key: suggestion.key, name: suggestion.name, type: 'SLA', uiHint: 'INPUT' } });
    if (field.type !== 'SLA') throw new Error('The reserved SLA field key belongs to another field type: ' + suggestion.key);
    const own = (name: string) => name.startsWith(workspace.slug + ': ');
    if (scheme && own(scheme.fieldScheme.name)) {
      const fieldSchemeId = scheme.fieldSchemeId;
      await tx.fieldSchemeField.upsert({ where: { fieldSchemeId_fieldId: { fieldSchemeId, fieldId: field.id } },
        update: {}, create: { fieldSchemeId, fieldId: field.id, orderIndex: 1000 + index } });
      for (const { screen, activityType } of scheme.assignments) {
        if (!own(screen.name) || !['REQUEST','INCIDENT'].includes(activityType.key)) continue;
        await tx.screenField.upsert({ where: { screenId_fieldId: { screenId: screen.id, fieldId: field.id } },
          update: {}, create: { screenId: screen.id, fieldId: field.id, orderIndex: 1000 + index } });
      }
    }
    if (portal) {
      const settings = { goal: suggestion.goal, minutes: suggestion.minutes, business: false, targets: {}, active: true };
      const policy = await tx.portalSlaPolicy.upsert({ where: { portalId_fieldId: { portalId: portal.id, fieldId: field.id } },
        update: {}, create: { portalId: portal.id, fieldId: field.id, ...settings } });
      await tx.portalSlaRevision.upsert({where:{policyId_version:{policyId:policy.id,version:1}},update:{},
        create:{policyId:policy.id,version:1,settings,actorId:portal.actorId}});
    }
  }
}
