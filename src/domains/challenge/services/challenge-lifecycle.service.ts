import type { Prisma } from '@prisma/client';
import {
  CHALLENGE_PHASE_BY_STEP,
  CHALLENGE_STEP_DURATION_SECONDS,
  CHALLENGE_STEP_KEYS,
} from '../challenge-steps.constants.js';

const PHASE_SEQUENCE = [
  'QUEUE',
  CHALLENGE_PHASE_BY_STEP.COMPLETE_ACTIVITY,
  CHALLENGE_PHASE_BY_STEP.CREATE_WIKIPAGE,
  CHALLENGE_PHASE_BY_STEP.EXPLORE_WORKSPACE,
  'RESULTS',
] as const;

function addSeconds(date: Date, seconds: number): Date {
  return new Date(date.getTime() + seconds * 1000);
}

function durationForPhase(phase: string): number | null {
  const key = CHALLENGE_STEP_KEYS.find((k) => CHALLENGE_PHASE_BY_STEP[k] === phase);
  if (!key) return null;
  return CHALLENGE_STEP_DURATION_SECONDS[key];
}

export async function startWaiting(tx: Prisma.TransactionClient, challengeId: string) {
  return tx.eventChallenge.update({
    where: { id: challengeId },
    data: {
      status: 'WAITING_FOR_PLAYERS',
      currentPhase: 'QUEUE',
      registrationOpen: true,
      currentPhaseStartedAt: null,
      currentPhaseEndsAt: null,
    },
  });
}

export async function runChallenge(tx: Prisma.TransactionClient, challengeId: string) {
  const now = new Date();
  const phase = CHALLENGE_PHASE_BY_STEP.COMPLETE_ACTIVITY;
  const duration = durationForPhase(phase)!;
  return tx.eventChallenge.update({
    where: { id: challengeId },
    data: {
      status: 'RUNNING',
      currentPhase: phase,
      registrationOpen: true,
      startedAt: now,
      currentPhaseStartedAt: now,
      currentPhaseEndsAt: addSeconds(now, duration),
    },
  });
}

export async function nextPhase(tx: Prisma.TransactionClient, challengeId: string) {
  const challenge = await tx.eventChallenge.findUniqueOrThrow({ where: { id: challengeId } });
  const idx = PHASE_SEQUENCE.indexOf(challenge.currentPhase as (typeof PHASE_SEQUENCE)[number]);
  if (idx < 0 || idx >= PHASE_SEQUENCE.length - 1) {
    throw new Error('NO_NEXT_PHASE');
  }
  const next = PHASE_SEQUENCE[idx + 1];
  const now = new Date();
  const duration = durationForPhase(next);
  return tx.eventChallenge.update({
    where: { id: challengeId },
    data: {
      currentPhase: next,
      currentPhaseStartedAt: duration ? now : null,
      currentPhaseEndsAt: duration ? addSeconds(now, duration) : null,
      status: next === 'RESULTS' ? 'RUNNING' : 'RUNNING',
    },
  });
}

export async function finishChallenge(tx: Prisma.TransactionClient, challengeId: string) {
  const now = new Date();
  return tx.eventChallenge.update({
    where: { id: challengeId },
    data: {
      status: 'FINISHED',
      currentPhase: 'RESULTS',
      endedAt: now,
      registrationOpen: false,
      currentPhaseEndsAt: null,
    },
  });
}
