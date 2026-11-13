import type { CatalogueEntityType, CatalogueRelationshipType } from '@prisma/client';
import type { CatalogueEntityKind } from './catalogue-authz.js';

export function kindToEntityType(kind: CatalogueEntityKind): CatalogueEntityType {
  if (kind === 'product') return 'PRODUCT';
  if (kind === 'service') return 'SERVICE';
  return 'COMPONENT';
}

export function entityTypeToKind(type: CatalogueEntityType): CatalogueEntityKind {
  if (type === 'PRODUCT') return 'product';
  if (type === 'SERVICE') return 'service';
  return 'component';
}

/** Canonical orientation: source is the "owner" side of the edge. */
export function relationshipTypeFor(
  left: CatalogueEntityKind,
  right: CatalogueEntityKind,
): CatalogueRelationshipType | null {
  if (left === 'product' && right === 'service') return 'PRODUCT_SERVICE';
  if (left === 'service' && right === 'product') return 'PRODUCT_SERVICE';
  if (left === 'product' && right === 'component') return 'PRODUCT_COMPONENT';
  if (left === 'component' && right === 'product') return 'PRODUCT_COMPONENT';
  if (left === 'service' && right === 'component') return 'SERVICE_COMPONENT';
  if (left === 'component' && right === 'service') return 'SERVICE_COMPONENT';
  return null;
}

export function canonicalizeEdge(
  leftKind: CatalogueEntityKind,
  leftId: string,
  rightKind: CatalogueEntityKind,
  rightId: string,
): { sourceEntityId: string; targetEntityId: string; relationshipType: CatalogueRelationshipType } | null {
  const relationshipType = relationshipTypeFor(leftKind, rightKind);
  if (!relationshipType) return null;
  if (relationshipType === 'PRODUCT_SERVICE') {
    return {
      relationshipType,
      sourceEntityId: leftKind === 'product' ? leftId : rightId,
      targetEntityId: leftKind === 'service' ? leftId : rightId,
    };
  }
  if (relationshipType === 'PRODUCT_COMPONENT') {
    return {
      relationshipType,
      sourceEntityId: leftKind === 'product' ? leftId : rightId,
      targetEntityId: leftKind === 'component' ? leftId : rightId,
    };
  }
  return {
    relationshipType,
    sourceEntityId: leftKind === 'service' ? leftId : rightId,
    targetEntityId: leftKind === 'component' ? leftId : rightId,
  };
}

export function relatedBucketKey(
  fromKind: CatalogueEntityKind,
  relatedKind: CatalogueEntityKind,
): 'products' | 'services' | 'components' | null {
  if (relatedKind === 'product') return 'products';
  if (relatedKind === 'service') return 'services';
  if (relatedKind === 'component') return 'components';
  void fromKind;
  return null;
}
