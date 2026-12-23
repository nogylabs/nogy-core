import { randomInt } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { CHALLENGE_STEP_KEYS } from '../challenge-steps.constants.js';

const ROLE_RANK: Record<string, number> = { GUEST: 0, MEMBER: 1, MANAGER: 2 };

function generateJoinToken(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let token = '';
  for (let i = 0; i < 6; i++) {
    token += chars[randomInt(chars.length)];
  }
  return token;
}

export async function generateUniqueJoinToken(tx: Prisma.TransactionClient): Promise<string> {
  for (let attempt = 0; attempt < 20; attempt++) {
    const joinToken = generateJoinToken();
    const existing = await tx.eventChallenge.findUnique({ where: { joinToken } });
    if (!existing) return joinToken;
  }
  throw new Error('Failed to generate unique join token');
}

export async function createChallengeWithSteps(
  tx: Prisma.TransactionClient,
  data: {
    code: string;
    name: string;
    description?: string | null;
    workspaceId: string;
    createdByUserId: string;
  },
) {
  const joinToken = await generateUniqueJoinToken(tx);
  const challenge = await tx.eventChallenge.create({
    data: {
      code: data.code,
      joinToken,
      name: data.name,
      description: data.description ?? null,
      workspaceId: data.workspaceId,
      createdByUserId: data.createdByUserId,
      status: 'DRAFT',
      currentPhase: 'QUEUE',
    },
  });

  await tx.eventChallengeStep.createMany({
    data: CHALLENGE_STEP_KEYS.map((stepKey, i) => ({
      challengeId: challenge.id,
      stepOrder: i + 1,
      stepKey,
    })),
  });

  return challenge;
}

export async function joinChallengeByToken(
  tx: Prisma.TransactionClient,
  joinToken: string,
  userId: string,
) {
  const challenge = await tx.eventChallenge.findUnique({
    where: { joinToken: joinToken.toUpperCase() },
  });
  if (!challenge) {
    throw new Error('CHALLENGE_NOT_FOUND');
  }
  if (!['WAITING_FOR_PLAYERS', 'RUNNING'].includes(challenge.status)) {
    throw new Error('CHALLENGE_NOT_JOINABLE');
  }
  if (!challenge.registrationOpen || challenge.currentPhase === 'RESULTS') {
    throw new Error('CHALLENGE_NOT_JOINABLE');
  }

  const existingMembership = await tx.workspaceMembership.findUnique({
    where: {
      workspaceId_userId: { workspaceId: challenge.workspaceId, userId },
    },
  });

  if (!existingMembership) {
    await tx.workspaceMembership.create({
      data: {
        workspaceId: challenge.workspaceId,
        userId,
        role: 'MEMBER',
        source: 'CHALLENGE',
        sourceReferenceId: challenge.id,
      },
    });
  } else if (!existingMembership.source) {
    await tx.workspaceMembership.update({
      where: { id: existingMembership.id },
      data: {
        source: 'CHALLENGE',
        sourceReferenceId: challenge.id,
      },
    });
  }

  const participant = await tx.eventChallengeParticipant.upsert({
    where: { challengeId_userId: { challengeId: challenge.id, userId } },
    create: {
      challengeId: challenge.id,
      userId,
      workspaceId: challenge.workspaceId,
      status: 'JOINED',
    },
    update: {},
  });

  return { challenge, participant };
}
