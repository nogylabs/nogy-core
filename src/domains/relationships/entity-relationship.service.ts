import { activityDetailPath, wikiPagePath, whiteboardPath } from '../../platform/routing/canonical-path.js';
import type { RelationshipEndpointType, RelationshipType, Prisma } from '@prisma/client';
import { WikiPageEventType } from '@prisma/client';
import prisma from '../../platform/persistence/prisma.js';
import { listDiscoverableWorkspaceIds } from '../../platform/authz/workspace-authz.service.js';
import {
  inverseBacklinkLabel,
  isAllowedRelationshipTuple,
} from './relationship-type-registry.js';
import { parseBlocksLinkMetadata, buildBlocksLinkMetadata } from './relationship-metadata.js';
import { calculateImpactCounts } from './impact-analysis.service.js';
import { createWikiPageEvent } from '../wiki/services/wiki-page-history.service.js';
import type {
  BacklinkItemDto,
  CategorizedActivityRelationshipsDto,
  CreateRelationshipResult,
  RelationshipTargetDto,
} from './relationship.types.js';

export class RelationshipValidationError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

type EndpointMeta = {
  canonicalPath: string;
  workspaceId: string;
  workspaceName: string;
  archivedAt: Date | null;
  key?: string;
  title: string;
  updatedAt: Date;
  activityTypeIcon?: string;
  activityTypeColor?: string;
  activityTypeName?: string;
};

async function loadEndpointMeta(
  type: RelationshipEndpointType,
  id: string,
): Promise<EndpointMeta | null> {
  if (type === 'ACTIVITY') {
    const row = await prisma.activity.findUnique({
      where: { id },
      select: {
        key: true,
        summary: true,
        archivedAt: true,
        updatedAt: true,
        workspace: { select: { id: true, slug: true, name: true } },
        activityType: { select: { icon: true, color: true, name: true } },
      },
    });
    if (!row) return null;
    return {
      canonicalPath: activityDetailPath(row.workspace.slug, row.key),
      workspaceId: row.workspace.id,
      workspaceName: row.workspace.name,
      archivedAt: row.archivedAt,
      key: row.key,
      title: row.summary,
      updatedAt: row.updatedAt,
      activityTypeIcon: row.activityType?.icon ?? undefined,
      activityTypeColor: row.activityType?.color ?? undefined,
      activityTypeName: row.activityType?.name ?? undefined,
    };
  }
  if (type === 'WIKI_PAGE') {
    const row = await prisma.wikiPage.findUnique({
      where: { id },
      select: {
        routeCode: true,
        title: true,
        archivedAt: true,
        updatedAt: true,
        wikiSpace: { select: { workspace: { select: { id: true, slug: true, name: true } } } },
      },
    });
    if (!row) return null;
    return {
      canonicalPath: wikiPagePath(row.wikiSpace.workspace.slug, row.title, row.routeCode),
      workspaceId: row.wikiSpace.workspace.id,
      workspaceName: row.wikiSpace.workspace.name,
      archivedAt: row.archivedAt,
      title: row.title,
      updatedAt: row.updatedAt,
    };
  }
  const row = await prisma.whiteboard.findUnique({
    where: { id },
    select: {
      routeCode: true,
      title: true,
      archivedAt: true,
      updatedAt: true,
      workspace: { select: { id: true, slug: true, name: true } },
    },
  });
  if (!row) return null;
  return {
    canonicalPath: whiteboardPath(row.workspace.slug, row.title, row.routeCode),
    workspaceId: row.workspace.id,
    workspaceName: row.workspace.name,
    archivedAt: row.archivedAt,
    title: row.title,
    updatedAt: row.updatedAt,
  };
}

async function workspaceIdForSource(
  sourceType: RelationshipEndpointType,
  sourceId: string,
): Promise<string | null> {
  const meta = await loadEndpointMeta(sourceType, sourceId);
  return meta?.workspaceId ?? null;
}

function isArchived(meta: EndpointMeta | null): boolean {
  return meta?.archivedAt != null;
}

async function filterReadableTarget<T extends { targetType: RelationshipEndpointType; targetId: string }>(
  rows: T[],
  readableWorkspaceIds: Set<string>,
): Promise<T[]> {
  const out: T[] = [];
  for (const row of rows) {
    const meta = await loadEndpointMeta(row.targetType, row.targetId);
    if (!meta || isArchived(meta)) continue;
    if (!readableWorkspaceIds.has(meta.workspaceId)) continue;
    out.push(row);
  }
  return out;
}

async function toTargetDto(
  row: {
    id: string;
    targetType: RelationshipEndpointType;
    targetId: string;
    relationshipType: RelationshipType;
    linkedAt: Date;
    metadata?: unknown;
  },
  asInverse: boolean,
): Promise<RelationshipTargetDto | null> {
  const meta = await loadEndpointMeta(row.targetType, row.targetId);
  if (!meta || isArchived(meta)) return null;
  const linkedAt = row.linkedAt.toISOString();
  const isUpdatedSinceLink =
    row.targetType === 'WIKI_PAGE' || row.targetType === 'WHITEBOARD'
      ? row.linkedAt < meta.updatedAt
      : undefined;

  let requiredStatus: string[] | undefined;
  let blockerCurrentStatusKey: string | undefined;
  if (row.relationshipType === 'BLOCKS' && row.targetType === 'ACTIVITY') {
    const blocksMeta = parseBlocksLinkMetadata(row.metadata);
    requiredStatus = blocksMeta?.requiredStatus;
    const blocker = await prisma.activity.findUnique({
      where: { id: row.targetId },
      select: { currentStatus: { select: { key: true } } },
    });
    blockerCurrentStatusKey = blocker?.currentStatus.key;
  }

  return {
    id: row.targetId,
    type: row.targetType,
    canonicalPath: meta.canonicalPath,
    key: meta.key,
    title: meta.title,
    workspaceId: meta.workspaceId,
    workspaceName: meta.workspaceName,
    relationType: row.relationshipType,
    relationshipId: row.id,
    linkedAt,
    isUpdatedSinceLink,
    targetUpdatedAt: meta.updatedAt.toISOString(),
    activityTypeIcon: row.targetType === 'ACTIVITY' ? meta.activityTypeIcon : undefined,
    activityTypeColor: row.targetType === 'ACTIVITY' ? meta.activityTypeColor : undefined,
    activityTypeName: row.targetType === 'ACTIVITY' ? meta.activityTypeName : undefined,
    requiredStatus,
    blockerCurrentStatusKey,
  };
}

export async function listForActivitySource(args: {
  activityId: string;
  userId: string;
  globalRole: string | undefined;
}): Promise<CategorizedActivityRelationshipsDto> {
  const readable = new Set(await listDiscoverableWorkspaceIds(args.userId, args.globalRole));

  const outbound = await prisma.entityRelationship.findMany({
    where: { sourceType: 'ACTIVITY', sourceId: args.activityId },
    orderBy: { linkedAt: 'desc' },
  });
  const inboundBlocks = await prisma.entityRelationship.findMany({
    where: {
      targetType: 'ACTIVITY',
      targetId: args.activityId,
      relationshipType: 'BLOCKS',
    },
    orderBy: { linkedAt: 'desc' },
  });
  const inboundRelates = await prisma.entityRelationship.findMany({
    where: {
      targetType: 'ACTIVITY',
      targetId: args.activityId,
      relationshipType: 'RELATES_TO',
    },
    orderBy: { linkedAt: 'desc' },
  });

  const filteredOutbound = await filterReadableTarget(outbound, readable);
  const filteredInboundBlocks = await filterReadableTarget(inboundBlocks, readable);
  const filteredInboundRelates = await filterReadableTarget(inboundRelates, readable);

  const dto: CategorizedActivityRelationshipsDto = {
    dependencies: { blocks: [], blockedBy: [], relatesTo: [], duplicates: [] },
    knowledge: { specifications: [], designs: [], references: [] },
    whiteboards: { referencedOn: [] },
    impact: { directCount: 0, indirectCount: 0 },
  };

  for (const row of filteredOutbound) {
    const item = await toTargetDto(row, false);
    if (!item) continue;
    switch (row.relationshipType) {
      case 'BLOCKS':
        dto.dependencies.blocks.push(item);
        break;
      case 'RELATES_TO':
        dto.dependencies.relatesTo.push(item);
        break;
      case 'DUPLICATES':
        dto.dependencies.duplicates.push(item);
        break;
      case 'SPECIFICATION':
        dto.knowledge.specifications.push(item);
        break;
      case 'DESIGN':
        dto.knowledge.designs.push(item);
        break;
      case 'REFERENCE':
        // NG-788-P4 — ACTIVITY→ACTIVITY REFERENCE joins Knowledge references (same as wiki)
        if (row.targetType === 'WIKI_PAGE' || row.targetType === 'ACTIVITY') {
          dto.knowledge.references.push(item);
        } else if (row.targetType === 'WHITEBOARD') {
          dto.whiteboards.referencedOn.push(item);
        }
        break;
    }
  }

  for (const row of filteredInboundBlocks) {
    const item = await toTargetDto(
      {
        id: row.id,
        targetType: 'ACTIVITY',
        targetId: row.sourceId,
        relationshipType: 'BLOCKS',
        linkedAt: row.linkedAt,
        metadata: row.metadata,
      },
      true,
    );
    if (item) dto.dependencies.blockedBy.push(item);
  }

  for (const row of filteredInboundRelates) {
    const item = await toTargetDto(
      {
        id: row.id,
        targetType: 'ACTIVITY',
        targetId: row.sourceId,
        relationshipType: 'RELATES_TO',
        linkedAt: row.linkedAt,
      },
      true,
    );
    if (item) dto.dependencies.relatesTo.push(item);
  }

  const impact = await calculateImpactCounts(args.activityId, readable);
  dto.impact = impact;

  return dto;
}

export async function listBacklinksForTarget(args: {
  targetType: RelationshipEndpointType;
  targetId: string;
  userId: string;
  globalRole: string | undefined;
}): Promise<BacklinkItemDto[]> {
  const readable = new Set(await listDiscoverableWorkspaceIds(args.userId, args.globalRole));
  const rows = await prisma.entityRelationship.findMany({
    where: { targetType: args.targetType, targetId: args.targetId, sourceType: 'ACTIVITY' },
    orderBy: { linkedAt: 'desc' },
  });

  const items: BacklinkItemDto[] = [];
  for (const row of rows) {
    const meta = await loadEndpointMeta('ACTIVITY', row.sourceId);
    if (!meta || isArchived(meta) || !readable.has(meta.workspaceId)) continue;
    items.push({
      id: row.sourceId,
      type: 'ACTIVITY',
      canonicalPath: meta.canonicalPath,
      key: meta.key,
      title: meta.title,
      workspaceId: meta.workspaceId,
      workspaceName: meta.workspaceName,
      relationType: row.relationshipType,
      inverseLabel: inverseBacklinkLabel(row.relationshipType),
      relationshipId: row.id,
      linkedAt: row.linkedAt.toISOString(),
      activityTypeIcon: meta.activityTypeIcon,
      activityTypeColor: meta.activityTypeColor,
      activityTypeName: meta.activityTypeName,
    });
  }
  return items;
}

export async function countReferencesForEntity(
  type: RelationshipEndpointType,
  id: string,
): Promise<number> {
  const asSource = await prisma.entityRelationship.count({
    where: { sourceType: type, sourceId: id },
  });
  const asTarget = await prisma.entityRelationship.count({
    where: { targetType: type, targetId: id },
  });
  return asSource + asTarget;
}

export async function countInboundActivityReferences(activityId: string): Promise<number> {
  return prisma.entityRelationship.count({
    where: { targetType: 'ACTIVITY', targetId: activityId },
  });
}

export async function purgeForEntity(type: RelationshipEndpointType, id: string): Promise<void> {
  await prisma.entityRelationship.deleteMany({
    where: {
      OR: [
        { sourceType: type, sourceId: id },
        { targetType: type, targetId: id },
      ],
    },
  });
}

export async function createOrReplace(args: {
  sourceType: RelationshipEndpointType;
  sourceId: string;
  targetType: RelationshipEndpointType;
  targetId: string;
  relationshipType: RelationshipType;
  createdByUserId: string;
  rejectDuplicateRelationshipType?: boolean;
  metadata?: Record<string, unknown>;
}): Promise<CreateRelationshipResult> {
  if (args.sourceType !== 'ACTIVITY') {
    throw new RelationshipValidationError('Only ACTIVITY sources are supported in MVP1');
  }
  if (args.sourceId === args.targetId && args.sourceType === args.targetType) {
    throw new RelationshipValidationError('Cannot link an entity to itself');
  }
  if (!isAllowedRelationshipTuple(args.sourceType, args.targetType, args.relationshipType)) {
    throw new RelationshipValidationError('Invalid relationship type for this endpoint pair');
  }

  const sourceMeta = await loadEndpointMeta(args.sourceType, args.sourceId);
  const targetMeta = await loadEndpointMeta(args.targetType, args.targetId);
  if (!sourceMeta || !targetMeta) {
    throw new RelationshipValidationError('Source or target not found', 404);
  }
  if (isArchived(sourceMeta) || isArchived(targetMeta)) {
    throw new RelationshipValidationError('Cannot link archived endpoints');
  }

  let parentChildWarning = false;
  if (args.targetType === 'ACTIVITY') {
    const target = await prisma.activity.findUnique({
      where: { id: args.targetId },
      select: { parentId: true },
    });
    const source = await prisma.activity.findUnique({
      where: { id: args.sourceId },
      select: { parentId: true },
    });
    if (target?.parentId === args.sourceId || source?.parentId === args.targetId) {
      parentChildWarning = true;
    }
  }

  const existingLink = await prisma.entityRelationship.findUnique({
    where: {
      sourceType_sourceId_targetType_targetId: {
        sourceType: args.sourceType,
        sourceId: args.sourceId,
        targetType: args.targetType,
        targetId: args.targetId,
      },
    },
    select: { id: true, relationshipType: true },
  });

  if (
    existingLink &&
    args.rejectDuplicateRelationshipType &&
    existingLink.relationshipType === args.relationshipType
  ) {
    throw new RelationshipValidationError('Link already exists', 409);
  }

  if (args.relationshipType === 'BLOCKS') {
    const required = parseBlocksLinkMetadata(args.metadata ?? {});
    if (!required?.requiredStatus.length) {
      throw new RelationshipValidationError(
        'BLOCKS links require metadata.required_status (non-empty string array)',
      );
    }
  }

  const metadataPayload: Prisma.InputJsonValue =
    args.relationshipType === 'BLOCKS' && args.metadata
      ? (buildBlocksLinkMetadata(parseBlocksLinkMetadata(args.metadata)!.requiredStatus) as Prisma.InputJsonValue)
      : ((args.metadata ?? {}) as Prisma.InputJsonValue);

  const row = await prisma.entityRelationship.upsert({
    where: {
      sourceType_sourceId_targetType_targetId: {
        sourceType: args.sourceType,
        sourceId: args.sourceId,
        targetType: args.targetType,
        targetId: args.targetId,
      },
    },
    create: {
      sourceType: args.sourceType,
      sourceId: args.sourceId,
      targetType: args.targetType,
      targetId: args.targetId,
      relationshipType: args.relationshipType,
      createdByUserId: args.createdByUserId,
      linkedAt: new Date(),
      metadata: metadataPayload,
    },
    update: {
      relationshipType: args.relationshipType,
      linkedAt: new Date(),
      createdByUserId: args.createdByUserId,
      metadata: metadataPayload,
    },
  });

  if (!existingLink && args.targetType === 'WIKI_PAGE') {
    let activityKey: string | undefined;
    if (args.sourceType === 'ACTIVITY') {
      const activity = await prisma.activity.findUnique({
        where: { id: args.sourceId },
        select: { key: true },
      });
      activityKey = activity?.key;
    }
    await createWikiPageEvent(prisma, {
      wikiPageId: args.targetId,
      type: WikiPageEventType.LINK_ADDED,
      actorId: args.createdByUserId,
      meta: {
        sourceType: args.sourceType,
        sourceId: args.sourceId,
        activityKey,
        relationshipType: args.relationshipType,
      },
    });
  }

  return {
    relationship: {
      id: row.id,
      sourceType: row.sourceType,
      sourceId: row.sourceId,
      targetType: row.targetType,
      targetId: row.targetId,
      relationshipType: row.relationshipType,
      linkedAt: row.linkedAt.toISOString(),
    },
    parentChildWarning,
  };
}

export async function deleteRelationship(args: {
  id: string;
  userId: string;
  globalRole: string | undefined;
}): Promise<void> {
  const row = await prisma.entityRelationship.findUnique({ where: { id: args.id } });
  if (!row) throw new RelationshipValidationError('Relationship not found', 404);
  const wsId = await workspaceIdForSource(row.sourceType, row.sourceId);
  if (!wsId) throw new RelationshipValidationError('Source not found', 404);

  if (row.targetType === 'WIKI_PAGE') {
    let activityKey: string | undefined;
    if (row.sourceType === 'ACTIVITY') {
      const activity = await prisma.activity.findUnique({
        where: { id: row.sourceId },
        select: { key: true },
      });
      activityKey = activity?.key;
    }
    await createWikiPageEvent(prisma, {
      wikiPageId: row.targetId,
      type: WikiPageEventType.LINK_REMOVED,
      actorId: args.userId,
      meta: {
        sourceType: row.sourceType,
        sourceId: row.sourceId,
        activityKey,
        relationshipType: row.relationshipType,
      },
    });
  }

  await prisma.entityRelationship.delete({ where: { id: args.id } });
}

export async function getRelationshipById(id: string) {
  return prisma.entityRelationship.findUnique({ where: { id } });
}

export async function workspaceIdForRelationshipSource(
  sourceType: RelationshipEndpointType,
  sourceId: string,
): Promise<string | null> {
  return workspaceIdForSource(sourceType, sourceId);
}

export async function listBlockEdgesForWorkspace(workspaceId: string): Promise<
  Array<{ relationshipId: string; sourceActivityId: string; targetActivityId: string }>
> {
  const activities = await prisma.activity.findMany({
    where: { workspaceId, archivedAt: null },
    select: { id: true },
  });
  const ids = new Set(activities.map((a) => a.id));
  const rows = await prisma.entityRelationship.findMany({
    where: {
      relationshipType: 'BLOCKS',
      sourceType: 'ACTIVITY',
      targetType: 'ACTIVITY',
    },
  });
  return rows
    .filter((r) => ids.has(r.sourceId) && ids.has(r.targetId))
    .map((r) => ({ relationshipId: r.id, sourceActivityId: r.sourceId, targetActivityId: r.targetId }));
}
