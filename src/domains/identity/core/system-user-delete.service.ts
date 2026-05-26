import prisma from '../../../platform/persistence/prisma.js';

export type DeleteSystemUserResult =
  | { ok: true }
  | { ok: false; status: number; message: string };

/**
 * Deletes a user after reassigning required FK references to the acting system admin.
 * Cascading relations (memberships, tokens, preferences, etc.) are removed via Prisma on delete.
 */
export async function deleteSystemUser(
  targetUserId: string,
  actorUserId: string
): Promise<DeleteSystemUserResult> {
  if (targetUserId === actorUserId) {
    return { ok: false, status: 400, message: 'You cannot delete your own account' };
  }

  const target = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: { id: true },
  });
  if (!target) {
    return { ok: false, status: 404, message: 'User not found' };
  }

  const actor = await prisma.user.findUnique({
    where: { id: actorUserId },
    select: { id: true },
  });
  if (!actor) {
    return { ok: false, status: 500, message: 'Internal server error' };
  }

  await prisma.$transaction(async (tx) => {
    await tx.workspace.updateMany({
      where: { ownerUserId: targetUserId },
      data: { ownerUserId: actorUserId },
    });

    await tx.activity.updateMany({
      where: { reporterId: targetUserId },
      data: { reporterId: actorUserId },
    });
    await tx.activity.updateMany({
      where: { assigneeId: targetUserId },
      data: { assigneeId: null },
    });
    await tx.activity.updateMany({
      where: { creatorId: targetUserId },
      data: { creatorId: null },
    });

    await tx.activityComment.updateMany({
      where: { authorId: targetUserId },
      data: { authorId: actorUserId },
    });

    await tx.board.updateMany({
      where: { ownerUserId: targetUserId },
      data: { ownerUserId: null },
    });

    await tx.wikiPage.updateMany({
      where: { createdByUserId: targetUserId },
      data: { createdByUserId: actorUserId },
    });
    await tx.wikiPage.updateMany({
      where: { updatedByUserId: targetUserId },
      data: { updatedByUserId: actorUserId },
    });

    await tx.storedFile.updateMany({
      where: { uploadedByUserId: targetUserId },
      data: { uploadedByUserId: actorUserId },
    });

    await tx.activityFlowVersion.updateMany({
      where: { lastEditedByUserId: targetUserId },
      data: { lastEditedByUserId: null },
    });
    await tx.activityFlowVersion.updateMany({
      where: { publishedByUserId: targetUserId },
      data: { publishedByUserId: null },
    });

    await tx.activityFieldValue.updateMany({
      where: { userId: targetUserId },
      data: { userId: null },
    });

    await tx.accessRequest.updateMany({
      where: { reviewedBy: targetUserId },
      data: { reviewedBy: null },
    });

    await tx.auditLog.updateMany({
      where: { actorId: targetUserId },
      data: { actorId: null },
    });

    await tx.activityEvent.updateMany({
      where: { actorId: targetUserId },
      data: { actorId: null },
    });

    await tx.sprint.updateMany({
      where: { createdById: targetUserId },
      data: { createdById: null },
    });

    await tx.user.delete({ where: { id: targetUserId } });
  });

  return { ok: true };
}
