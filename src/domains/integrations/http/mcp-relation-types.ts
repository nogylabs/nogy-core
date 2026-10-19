import type { RelationshipType } from '@prisma/client';
import { RelationshipValidationError } from '../../relationships/entity-relationship.service.js';

const ACTIVITY_ACTIVITY_TYPES = new Set(['relates_to', 'blocks', 'blocked_by']);
const ACTIVITY_WIKI_TYPES = new Set(['documents', 'specification', 'design', 'reference']);

export function parseMcpActivityActivityRelation(relationType: string): {
  sourceActivityId: string;
  targetActivityId: string;
  relationshipType: RelationshipType;
} {
  const key = relationType.trim().toLowerCase();
  if (!ACTIVITY_ACTIVITY_TYPES.has(key)) {
    throw new RelationshipValidationError(`Invalid relationType for activity↔activity: ${relationType}`);
  }
  return {
    sourceActivityId: '',
    targetActivityId: '',
    relationshipType: key === 'blocks' ? 'BLOCKS' : 'RELATES_TO',
  };
}

export function resolveMcpActivityActivityLink(params: {
  sourceActivityId: string;
  targetActivityId: string;
  relationType: string;
}): {
  sourceActivityId: string;
  targetActivityId: string;
  relationshipType: RelationshipType;
} {
  const key = params.relationType.trim().toLowerCase();
  if (!ACTIVITY_ACTIVITY_TYPES.has(key)) {
    throw new RelationshipValidationError(`Invalid relationType: ${params.relationType}`);
  }
  if (key === 'blocked_by') {
    return {
      sourceActivityId: params.targetActivityId,
      targetActivityId: params.sourceActivityId,
      relationshipType: 'BLOCKS',
    };
  }
  if (key === 'blocks') {
    return {
      sourceActivityId: params.sourceActivityId,
      targetActivityId: params.targetActivityId,
      relationshipType: 'BLOCKS',
    };
  }
  return {
    sourceActivityId: params.sourceActivityId,
    targetActivityId: params.targetActivityId,
    relationshipType: 'RELATES_TO',
  };
}

export function resolveMcpActivityWikiLink(relationType: string): RelationshipType {
  const key = relationType.trim().toLowerCase();
  if (key === 'documents' || key === 'reference') return 'REFERENCE';
  if (key === 'specification') return 'SPECIFICATION';
  if (key === 'design') return 'DESIGN';
  if (!ACTIVITY_WIKI_TYPES.has(key)) {
    throw new RelationshipValidationError(`Invalid relationType for activity↔wiki: ${relationType}`);
  }
  return 'REFERENCE';
}

export function mcpRelationTypeLabel(type: RelationshipType, inverse: boolean): string {
  if (type === 'BLOCKS') return inverse ? 'blocked_by' : 'blocks';
  if (type === 'RELATES_TO') return 'relates_to';
  if (type === 'REFERENCE' || type === 'SPECIFICATION' || type === 'DESIGN') return 'documents';
  return type.toLowerCase();
}
