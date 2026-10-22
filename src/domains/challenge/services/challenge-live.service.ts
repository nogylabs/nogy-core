import prisma from '../../../platform/persistence/prisma.js';
import { SCORING_ACTIONS } from '../challenge-scoring.constants.js';
import { missionIndexForPhase, stepKeyForPhase } from '../challenge-steps.constants.js';
import { challengeStepImageFlags } from './challenge-step-image.service.js';

const ACTION_LABELS: Record<string, string> = {
  COMPLETE_ACTIVITY: 'Completed activity',
  CREATE_WIKIPAGE: 'Created wiki page',
  OPEN_ACTIVITIES: 'Opened Activities',
  OPEN_PLAN: 'Opened Plan',
  OPEN_INSIGHTS: 'Opened Insights',
  OPEN_WIKIPAGE: 'Opened Wiki',
  ADD_COMMENT: 'Added comment',
  ADD_ATTACHMENT: 'Added attachment',
  EDIT_ACTIVITY: 'Updated activity',
  CREATE_ACTIVITY: 'Created activity',
  SEARCH_FILTER_APPLIED: 'Applied a search filter',
  OPEN_CATEGORY_TODO: 'Opened To do',
  OPEN_CATEGORY_IN_PROGRESS: 'Opened In progress',
  OPEN_CATEGORY_BLOCKED: 'Opened Blocked',
  OPEN_CATEGORY_WAITING: 'Opened Waiting',
  OPEN_CATEGORY_DONE: 'Opened Done',
  WHITEBOARDS_VIEWED: 'Opened Whiteboards',
  WHITEBOARD_OPENED: 'Opened a whiteboard',
  ACCOUNT_VIEWED: 'Opened Account',
  PROFILE_PHOTO_UPLOADED: 'Uploaded a profile photo',
  PAT_CREATED: 'Created a personal access token',
};

export async function getChallengeLiveState(challengeId: string, isAdmin = false) {
  const challenge = await prisma.eventChallenge.findUnique({
    where: { id: challengeId },
    include: {
      workspace: { select: { id: true, name: true } },
      participants: {
        include: { user: { select: { id: true, fullName: true, email: true } } },
        orderBy: [{ score: 'desc' }, { joinedAt: 'asc' }],
      },
    },
  });
  if (!challenge) return null;

  const recentScores = await prisma.eventChallengeScoreEvent.findMany({
    where: { challengeId },
    orderBy: { occurredAt: 'desc' },
    take: 20,
    include: {
      participant: { include: { user: { select: { id: true, fullName: true, email: true } } } },
    },
  });

  const feed = recentScores.map((s) => ({
    id: s.id,
    userId: s.userId,
    name: s.participant.user.fullName || s.participant.user.email,
    action: ACTION_LABELS[s.actionKey] ?? s.actionKey,
    points: s.finalPoints,
    occurredAt: s.occurredAt,
  }));

  const leaderboard = challenge.participants.slice(0, isAdmin ? 50 : 10).map((p, i) => ({
    rank: i + 1,
    userId: p.userId,
    name: p.user.fullName || p.user.email,
    score: p.score,
  }));

  const missionScores = await prisma.eventChallengeScoreEvent.groupBy({
    by: ['participantId', 'stepKey'],
    where: { challengeId, stepKey: { not: null } },
    _sum: { finalPoints: true },
  });

  const missionCompleteByParticipant = new Map<string, Set<string>>();
  for (const row of missionScores) {
    if (!row.stepKey) continue;
    const set = missionCompleteByParticipant.get(row.participantId) ?? new Set();
    if ((row._sum.finalPoints ?? 0) >= 50) set.add(row.stepKey);
    missionCompleteByParticipant.set(row.participantId, set);
  }

  const steps = await prisma.eventChallengeStep.findMany({
    where: { challengeId },
    orderBy: { stepOrder: 'asc' },
    select: { id: true, stepKey: true },
  });
  const images = await challengeStepImageFlags(steps.map((step) => step.id));

  return {
    challenge: {
      id: challenge.id,
      code: challenge.code,
      joinToken: challenge.joinToken,
      name: challenge.name,
      workspaceId: challenge.workspaceId,
      workspaceName: challenge.workspace.name,
      status: challenge.status,
      currentPhase: challenge.currentPhase,
      currentPhaseStartedAt: challenge.currentPhaseStartedAt,
      currentPhaseEndsAt: challenge.currentPhaseEndsAt,
      missionIndex: stepKeyForPhase(challenge.currentPhase) ? missionIndexForPhase(challenge.currentPhase) : 0,
    },
    participantCount: challenge.participants.length,
    participants: challenge.participants.map((p) => ({
      id: p.id,
      userId: p.userId,
      name: p.user.fullName || p.user.email,
      score: p.score,
      joinedAt: p.joinedAt,
    })),
    leaderboard,
    recentScoreEvents: feed,
    stepImages: steps.map((step) => ({
      stepKey: step.stepKey,
      hasFile: images.has(step.id),
    })),
    joinUrl: `/register?game=${challenge.joinToken}`,
  };
}

export async function getParticipantMyState(challengeId: string, userId: string) {
  const participant = await prisma.eventChallengeParticipant.findUnique({
    where: { challengeId_userId: { challengeId, userId } },
  });
  if (!participant) return null;

  const challenge = await prisma.eventChallenge.findUnique({ where: { id: challengeId } });
  if (!challenge) return null;

  const recent = await prisma.eventChallengeScoreEvent.findMany({
    where: { participantId: participant.id },
    orderBy: { occurredAt: 'desc' },
    take: 5,
  });

  const scoredKeys = new Set(
    (
      await prisma.eventChallengeScoreEvent.findMany({
        where: { participantId: participant.id },
        select: { actionKey: true },
      })
    ).map((r) => r.actionKey),
  );

  const scorableActions = SCORING_ACTIONS.filter(
    (a) => a.stepKey === 'EXPLORE_WORKSPACE' && a.basePoints > 0,
  ).map((a) => ({
    actionKey: a.actionKey,
    label: ACTION_LABELS[a.actionKey] ?? a.actionKey,
    basePoints: a.basePoints,
    scored: scoredKeys.has(a.actionKey),
  }));

  return {
    participantId: participant.id,
    score: participant.score,
    currentPhase: challenge.currentPhase,
    currentPhaseEndsAt: challenge.currentPhaseEndsAt,
    missionIndex: missionIndexForPhase(challenge.currentPhase),
    recentScoreEvents: recent.map((r) => ({
      id: r.id,
      actionKey: r.actionKey,
      label: ACTION_LABELS[r.actionKey] ?? r.actionKey,
      finalPoints: r.finalPoints,
      occurredAt: r.occurredAt,
    })),
    scorableActions,
  };
}
