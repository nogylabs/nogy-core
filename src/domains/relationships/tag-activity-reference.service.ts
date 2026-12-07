import type { Prisma } from '@prisma/client';
import prisma from '../../platform/persistence/prisma.js';
import { can } from '../../platform/authz/workspace-authz.service.js';
import { isAllowedRelationshipTuple } from './relationship-type-registry.js';
import type { MentionSourceKind } from '../notifications/mention-notification-emitters.js';

export type TagReferenceApplyResult =
  | { status: 'created'; relationshipId: string }
  | { status: 'already_exists'; relationshipId: string; relationshipType: string }
  | { status: 'skipped_other_edge'; relationshipId: string; relationshipType: string }
  | { status: 'permission_denied'; message: string }
  | { status: 'skipped_self' }
  | { status: 'not_found'; message: string }
  | { status: 'invalid'; message: string };

export type TagReferenceWarning = {
  code: 'RELATIONSHIP_PERMISSION_DENIED' | 'RELATIONSHIP_SKIPPED';
  targetActivityId: string;
  message: string;
};

type Db = Prisma.TransactionClient | typeof prisma;

/**
 * NG-788-P4 — create REFERENCE from committed activity tags without replacing
 * an existing edge of another type (unique endpoint pair).
 *
 * Description/comment: parent activity → target activity REFERENCE
 * Wiki: target activity → wiki page REFERENCE (Knowledge backlink direction)
 */
export async function applyTagActivityReference(args: {
  db?: Db;
  sourceKind: MentionSourceKind;
  sourceId: string;
  parentActivityId?: string | null;
  targetActivityId: string;
  actorUserId: string;
  actorGlobalRole?: string;
}): Promise<TagReferenceApplyResult> {
  const db = args.db ?? prisma;

  let sourceType: 'ACTIVITY' = 'ACTIVITY';
  let sourceId: string;
  let targetType: 'ACTIVITY' | 'WIKI_PAGE';
  let targetId: string;

  if (args.sourceKind === 'WIKI_PAGE') {
    sourceId = args.targetActivityId;
    targetType = 'WIKI_PAGE';
    targetId = args.sourceId;
  } else {
    const parentId =
      args.sourceKind === 'ACTIVITY'
        ? args.sourceId
        : args.parentActivityId ?? null;
    if (!parentId) {
      return { status: 'invalid', message: 'Missing parent activity for comment reference' };
    }
    sourceId = parentId;
    targetType = 'ACTIVITY';
    targetId = args.targetActivityId;
  }

  if (sourceType === 'ACTIVITY' && targetType === 'ACTIVITY' && sourceId === targetId) {
    return { status: 'skipped_self' };
  }

  if (!isAllowedRelationshipTuple(sourceType, targetType, 'REFERENCE')) {
    return { status: 'invalid', message: 'REFERENCE not allowed for this endpoint pair' };
  }

  const sourceActivity = await db.activity.findUnique({
    where: { id: sourceId },
    select: { id: true, workspaceId: true, archivedAt: true },
  });
  if (!sourceActivity || sourceActivity.archivedAt) {
    return { status: 'not_found', message: 'Source activity not found' };
  }

  if (targetType === 'ACTIVITY') {
    const target = await db.activity.findUnique({
      where: { id: targetId },
      select: { id: true, archivedAt: true },
    });
    if (!target || target.archivedAt) {
      return { status: 'not_found', message: 'Target activity not found' };
    }
  } else {
    const page = await db.wikiPage.findFirst({
      where: { id: targetId, archivedAt: null },
      select: { id: true },
    });
    if (!page) {
      return { status: 'not_found', message: 'Wiki page not found' };
    }
  }

  const mayLink = await can(
    args.actorUserId,
    args.actorGlobalRole,
    sourceActivity.workspaceId,
    'EDIT_ACTIVITIES',
  );
  if (!mayLink) {
    return {
      status: 'permission_denied',
      message: 'Inline reference saved; relationship was not created (insufficient permission)',
    };
  }

  const existing = await db.entityRelationship.findUnique({
    where: {
      sourceType_sourceId_targetType_targetId: {
        sourceType,
        sourceId,
        targetType,
        targetId,
      },
    },
    select: { id: true, relationshipType: true },
  });

  if (existing) {
    if (existing.relationshipType === 'REFERENCE') {
      return {
        status: 'already_exists',
        relationshipId: existing.id,
        relationshipType: existing.relationshipType,
      };
    }
    return {
      status: 'skipped_other_edge',
      relationshipId: existing.id,
      relationshipType: existing.relationshipType,
    };
  }

  const created = await db.entityRelationship.create({
    data: {
      sourceType,
      sourceId,
      targetType,
      targetId,
      relationshipType: 'REFERENCE',
      createdByUserId: args.actorUserId,
      linkedAt: new Date(),
      metadata: { source: 'tagging', sourceKind: args.sourceKind },
    },
    select: { id: true },
  });

  return { status: 'created', relationshipId: created.id };
}

export function warningFromTagResult(
  targetActivityId: string,
  result: TagReferenceApplyResult,
): TagReferenceWarning | null {
  if (result.status === 'permission_denied') {
    return {
      code: 'RELATIONSHIP_PERMISSION_DENIED',
      targetActivityId,
      message: result.message,
    };
  }
  if (result.status === 'skipped_other_edge') {
    return {
      code: 'RELATIONSHIP_SKIPPED',
      targetActivityId,
      message: `Existing ${result.relationshipType} link preserved; REFERENCE not created`,
    };
  }
  return null;
}
