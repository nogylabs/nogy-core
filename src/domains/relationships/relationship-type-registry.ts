import type { RelationshipEndpointType, RelationshipType } from '@prisma/client';

export type AllowedTuple = {
  sourceType: RelationshipEndpointType;
  targetType: RelationshipEndpointType;
  relationshipType: RelationshipType;
};

const ALLOWED: AllowedTuple[] = [
  { sourceType: 'ACTIVITY', targetType: 'ACTIVITY', relationshipType: 'BLOCKS' },
  { sourceType: 'ACTIVITY', targetType: 'ACTIVITY', relationshipType: 'RELATES_TO' },
  { sourceType: 'ACTIVITY', targetType: 'ACTIVITY', relationshipType: 'DUPLICATES' },
  // NG-788-P4 / Q788.1 — directional activity tagging references
  { sourceType: 'ACTIVITY', targetType: 'ACTIVITY', relationshipType: 'REFERENCE' },
  { sourceType: 'ACTIVITY', targetType: 'WIKI_PAGE', relationshipType: 'SPECIFICATION' },
  { sourceType: 'ACTIVITY', targetType: 'WIKI_PAGE', relationshipType: 'DESIGN' },
  { sourceType: 'ACTIVITY', targetType: 'WIKI_PAGE', relationshipType: 'REFERENCE' },
  { sourceType: 'ACTIVITY', targetType: 'WHITEBOARD', relationshipType: 'REFERENCE' },
];

export function isAllowedRelationshipTuple(
  sourceType: RelationshipEndpointType,
  targetType: RelationshipEndpointType,
  relationshipType: RelationshipType,
): boolean {
  return ALLOWED.some(
    (t) =>
      t.sourceType === sourceType &&
      t.targetType === targetType &&
      t.relationshipType === relationshipType,
  );
}

export function inverseBacklinkLabel(relationshipType: RelationshipType): string {
  switch (relationshipType) {
    case 'BLOCKS':
      return 'Blocked By';
    case 'RELATES_TO':
      return 'Relates To';
    case 'DUPLICATES':
      return 'Duplicates';
    case 'SPECIFICATION':
      return 'Specified By';
    case 'DESIGN':
      return 'Designed By';
    case 'REFERENCE':
      return 'Referenced By';
    default:
      return 'Linked';
  }
}

export function uiSectionKey(relationshipType: RelationshipType): 'dependencies' | 'knowledge' | 'whiteboards' {
  switch (relationshipType) {
    case 'BLOCKS':
    case 'RELATES_TO':
    case 'DUPLICATES':
      return 'dependencies';
    case 'SPECIFICATION':
    case 'DESIGN':
    case 'REFERENCE':
      return 'knowledge';
    default:
      return 'dependencies';
  }
}

export function isPlanningBlockEdge(relationshipType: RelationshipType, sourceType: RelationshipEndpointType, targetType: RelationshipEndpointType): boolean {
  return relationshipType === 'BLOCKS' && sourceType === 'ACTIVITY' && targetType === 'ACTIVITY';
}

export function relationshipTypesForTarget(targetType: RelationshipEndpointType): RelationshipType[] {
  switch (targetType) {
    case 'ACTIVITY':
      return ['BLOCKS', 'RELATES_TO', 'DUPLICATES', 'REFERENCE'];
    case 'WIKI_PAGE':
      return ['SPECIFICATION', 'DESIGN', 'REFERENCE'];
    case 'WHITEBOARD':
      return ['REFERENCE'];
    default:
      return [];
  }
}
