import type { PlatformEvent, Prisma } from '@prisma/client';
import { tryScorePlatformEvent } from '../services/challenge-scoring.service.js';

export async function onChallengePlatformEvent(
  tx: Prisma.TransactionClient,
  platformEvent: PlatformEvent,
): Promise<void> {
  if (!platformEvent.actorUserId) return;

  const challenges = platformEvent.workspaceId
    ? await tx.eventChallenge.findMany({
        where: {
          workspaceId: platformEvent.workspaceId,
          status: 'RUNNING',
        },
      })
    : await tx.eventChallenge.findMany({
        where: {
          status: 'RUNNING',
          participants: { some: { userId: platformEvent.actorUserId } },
        },
      });

  for (const challenge of challenges) {
    const participant = await tx.eventChallengeParticipant.findUnique({
      where: {
        challengeId_userId: {
          challengeId: challenge.id,
          userId: platformEvent.actorUserId,
        },
      },
    });
    if (!participant) continue;
    await tryScorePlatformEvent(
      tx,
      challenge,
      participant.id,
      platformEvent.actorUserId,
      platformEvent,
    );
  }
}
