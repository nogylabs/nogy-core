import prisma from '../../../platform/persistence/prisma.js';
import { PLATFORM_EVENT_TYPES } from '../../../platform/events/platform-events.catalog.js';

export async function getChallengeResults(challengeId: string) {
  const challenge = await prisma.eventChallenge.findUnique({
    where: { id: challengeId },
    include: {
      workspace: { select: { name: true } },
      participants: {
        include: { user: { select: { id: true, fullName: true, email: true } } },
        orderBy: [{ score: 'desc' }, { joinedAt: 'asc' }],
      },
    },
  });
  if (!challenge) return null;

  const scoreByParticipant = await prisma.eventChallengeScoreEvent.groupBy({
    by: ['participantId', 'stepKey'],
    where: { challengeId },
    _max: { finalPoints: true },
  });

  const missionFlags = new Map<string, { m1: boolean; m2: boolean; m3: boolean }>();
  for (const p of challenge.participants) {
    missionFlags.set(p.id, { m1: false, m2: false, m3: false });
  }
  for (const row of scoreByParticipant) {
    const flags = missionFlags.get(row.participantId);
    if (!flags || !row.stepKey) continue;
    if (row.stepKey === 'COMPLETE_ACTIVITY') flags.m1 = true;
    if (row.stepKey === 'CREATE_WIKIPAGE') flags.m2 = true;
    if (row.stepKey === 'EXPLORE_WORKSPACE') flags.m3 = true;
  }

  const leaderboard = challenge.participants.map((p, i) => ({
    rank: i + 1,
    userId: p.userId,
    name: p.user.fullName || p.user.email,
    score: p.score,
    missions: missionFlags.get(p.id) ?? { m1: false, m2: false, m3: false },
  }));

  const wsId = challenge.workspaceId;
  const [
    participants,
    activitiesCompleted,
    wikiCreated,
    comments,
    attachments,
    platformEvents,
  ] = await Promise.all([
    prisma.eventChallengeParticipant.count({ where: { challengeId } }),
    prisma.platformEvent.count({
      where: { workspaceId: wsId, eventType: PLATFORM_EVENT_TYPES.ACTIVITY_COMPLETED },
    }),
    prisma.platformEvent.count({
      where: { workspaceId: wsId, eventType: PLATFORM_EVENT_TYPES.WIKIPAGE_CREATED },
    }),
    prisma.platformEvent.count({
      where: { workspaceId: wsId, eventType: PLATFORM_EVENT_TYPES.ACTIVITY_COMMENTED },
    }),
    prisma.platformEvent.count({
      where: { workspaceId: wsId, eventType: PLATFORM_EVENT_TYPES.ACTIVITY_ATTACHMENT_ADDED },
    }),
    prisma.platformEvent.count({ where: { workspaceId: wsId } }),
  ]);

  return {
    challenge: {
      id: challenge.id,
      name: challenge.name,
      workspaceName: challenge.workspace.name,
      status: challenge.status,
    },
    leaderboard,
    stats: {
      totalParticipants: participants,
      activitiesCompleted,
      wikiPagesCreated: wikiCreated,
      commentsAdded: comments,
      attachmentsAdded: attachments,
      platformEventsCaptured: platformEvents,
    },
  };
}
