import type { RelationshipEndpointType, RelationshipType } from '@prisma/client';

export type RelationshipTargetDto = {
  canonicalPath?: string;
  id: string;
  type: RelationshipEndpointType;
  key?: string;
  title: string;
  workspaceId: string;
  workspaceName: string;
  relationType: RelationshipType;
  relationshipId: string;
  linkedAt: string;
  isUpdatedSinceLink?: boolean;
  targetUpdatedAt?: string;
  isAutomatic?: boolean;
  activityTypeIcon?: string;
  activityTypeColor?: string;
  activityTypeName?: string;
  /** NG-724-P4 — BLOCKS DAG: statuses on blocker that unblock the dependent */
  requiredStatus?: string[];
  /** Current status key of activity blocker target */
  blockerCurrentStatusKey?: string;
};

export type CategorizedActivityRelationshipsDto = {
  dependencies: {
    blocks: RelationshipTargetDto[];
    blockedBy: RelationshipTargetDto[];
    relatesTo: RelationshipTargetDto[];
    duplicates: RelationshipTargetDto[];
  };
  knowledge: {
    specifications: RelationshipTargetDto[];
    designs: RelationshipTargetDto[];
    references: RelationshipTargetDto[];
  };
  whiteboards: {
    referencedOn: RelationshipTargetDto[];
  };
  impact: {
    directCount: number;
    indirectCount: number;
  };
};

export type BacklinkItemDto = {
  canonicalPath?: string;
  id: string;
  type: RelationshipEndpointType;
  key?: string;
  title: string;
  workspaceId: string;
  workspaceName: string;
  relationType: RelationshipType;
  inverseLabel: string;
  relationshipId: string;
  linkedAt: string;
  activityTypeIcon?: string;
  activityTypeColor?: string;
  activityTypeName?: string;
};

export type CreateRelationshipResult = {
  relationship: {
    id: string;
    sourceType: RelationshipEndpointType;
    sourceId: string;
    targetType: RelationshipEndpointType;
    targetId: string;
    relationshipType: RelationshipType;
    linkedAt: string;
  };
  parentChildWarning: boolean;
};
