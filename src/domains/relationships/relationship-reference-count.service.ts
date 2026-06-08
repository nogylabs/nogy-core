import type { RelationshipEndpointType } from '@prisma/client';
import { countInboundActivityReferences, countReferencesForEntity } from './entity-relationship.service.js';

export async function getEntityRelationshipReferenceCount(
  type: RelationshipEndpointType,
  id: string,
): Promise<{ inboundActivities: number; totalReferences: number }> {
  if (type === 'ACTIVITY') {
    const inboundActivities = await countInboundActivityReferences(id);
    return { inboundActivities, totalReferences: inboundActivities };
  }
  const inbound = await countReferencesForEntity(type, id);
  return { inboundActivities: inbound, totalReferences: inbound };
}
