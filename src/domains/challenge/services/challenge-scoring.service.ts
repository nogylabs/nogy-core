import type { EventChallenge, PlatformEvent, Prisma } from '@prisma/client';
import { findScoringAction } from '../challenge-scoring.constants.js';
import { CHALLENGE_STEP_DURATION_SECONDS, stepKeyForPhase } from '../challenge-steps.constants.js';

export function computeSpeedMultiplier(
  challenge: Pick<EventChallenge, 'currentPhaseEndsAt'>,
  stepKey: string | null,
): number {
  if (!challenge.currentPhaseEndsAt || !stepKey) return 1;
  const total = CHALLENGE_STEP_DURATION_SECONDS[stepKey as keyof typeof CHALLENGE_STEP_DURATION_SECONDS];
  if (!total) return 1;
  const remainingMs = challenge.currentPhaseEndsAt.getTime() - Date.now();
  const remainingSeconds = Math.max(0, remainingMs / 1000);
  const raw = remainingSeconds / total + 1;
  return Math.min(2, Math.max(1, raw));
}

export async function tryScorePlatformEvent(
  tx: Prisma.TransactionClient,
  challenge: EventChallenge,
  participantId: string,
  userId: string,
  platformEvent: PlatformEvent,
): Promise<{ scored: boolean; finalPoints?: number; actionKey?: string }> {
  if (challenge.status !== 'RUNNING') return { scored: false };
  if (!platformEvent.actorUserId || platformEvent.actorUserId !== userId) return { scored: false };
  if (platformEvent.workspaceId && platformEvent.workspaceId !== challenge.workspaceId) {
    return { scored: false };
  }

  const action = findScoringAction(platformEvent.eventType);
  if (!action || action.basePoints <= 0) return { scored: false };

  const activeStepKey = stepKeyForPhase(challenge.currentPhase);
  if (action.stepKey && action.stepKey !== activeStepKey) return { scored: false };

  if (action.actionKey === 'COMPLETE_ACTIVITY') {
    const activityId = platformEvent.entityId;
    if (!activityId) return { scored: false };
    const activity = await tx.activity.findUnique({
      where: { id: activityId },
      select: { reporterId: true, workspaceId: true, completedAt: true },
    });
    if (
      !activity ||
      activity.workspaceId !== challenge.workspaceId ||
      activity.reporterId !== userId ||
      !activity.completedAt
    ) {
      return { scored: false };
    }
  }

  if (action.actionKey === 'CREATE_WIKIPAGE') {
    const pageId = platformEvent.entityId;
    if (!pageId) return { scored: false };
    const page = await tx.wikiPage.findUnique({
      where: { id: pageId },
      select: { createdByUserId: true, wikiSpace: { select: { workspaceId: true } } },
    });
    if (
      !page ||
      page.wikiSpace.workspaceId !== challenge.workspaceId ||
      page.createdByUserId !== userId
    ) {
      return { scored: false };
    }
  }

  const alreadyScored = await tx.eventChallengeScoreEvent.findFirst({
    where: {
      challengeId: challenge.id,
      participantId,
      actionKey: action.actionKey,
    },
    select: { id: true },
  });
  if (alreadyScored) return { scored: false };

  try {
    const multiplier = computeSpeedMultiplier(challenge, action.stepKey);
    const finalPoints = Math.round(action.basePoints * multiplier);

    await tx.eventChallengeScoreEvent.create({
      data: {
        challengeId: challenge.id,
        participantId,
        userId,
        platformEventId: platformEvent.id,
        stepKey: action.stepKey,
        actionKey: action.actionKey,
        basePoints: action.basePoints,
        multiplier,
        finalPoints,
      },
    });

    await tx.eventChallengeParticipant.update({
      where: { id: participantId },
      data: {
        score: { increment: finalPoints },
        lastScoreAt: new Date(),
        lastProcessedEventAt: platformEvent.createdAt,
      },
    });

    return { scored: true, finalPoints, actionKey: action.actionKey };
  } catch (err: unknown) {
    if (err && typeof err === 'object' && 'code' in err && (err as { code: string }).code === 'P2002') {
      return { scored: false };
    }
    throw err;
  }
}
