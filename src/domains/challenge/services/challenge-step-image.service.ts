import { StoredFileKind, StoredFileOwnerType } from '@prisma/client';
import { readFile } from 'fs/promises';
import path from 'path';
import prisma from '../../../platform/persistence/prisma.js';
import {
  createStoredFile,
  getStoredFileBufferById,
  linkStoredFile,
  unlinkStoredFileLink,
} from '../../../platform/storage/stored-file.service.js';

const SAMPLE_BY_ORDER: Record<number, string> = {
  1: 'step-1.gif',
  2: 'step-2.gif',
  3: 'step-3.gif',
};

const IMAGE_MIMES = new Set(['image/gif', 'image/png', 'image/jpeg', 'image/webp']);

function sampleGifPath(fileName: string): string {
  return path.join(process.cwd(), 'assets/challenge', fileName);
}

export async function challengeStepImageFlags(stepIds: string[]): Promise<Set<string>> {
  if (stepIds.length === 0) return new Set();
  const links = await prisma.storedFileLink.findMany({
    where: {
      ownerType: StoredFileOwnerType.EVENT_CHALLENGE_STEP,
      ownerId: { in: stepIds },
      kind: StoredFileKind.CHALLENGE_STEP_IMAGE,
      file: { deletedAt: null },
    },
    select: { ownerId: true },
  });
  return new Set(links.map((link) => link.ownerId));
}

export async function seedChallengeStepImages(challengeId: string, uploadedByUserId: string): Promise<void> {
  const steps = await prisma.eventChallengeStep.findMany({
    where: { challengeId },
    orderBy: { stepOrder: 'asc' },
  });

  for (const step of steps) {
    const fileName = SAMPLE_BY_ORDER[step.stepOrder];
    if (!fileName) continue;
    const already = await prisma.storedFileLink.findFirst({
      where: {
        ownerType: StoredFileOwnerType.EVENT_CHALLENGE_STEP,
        ownerId: step.id,
        kind: StoredFileKind.CHALLENGE_STEP_IMAGE,
        file: { deletedAt: null },
      },
      select: { id: true },
    });
    if (already) continue;

    const payload = await readFile(sampleGifPath(fileName));
    const created = await createStoredFile({
      payload,
      originalFileName: fileName,
      mimeType: 'image/gif',
      uploadedByUserId,
      storageDomain: 'CHALLENGE_STEP_IMAGE',
    });
    await linkStoredFile({
      fileId: created.id,
      ownerType: StoredFileOwnerType.EVENT_CHALLENGE_STEP,
      ownerId: step.id,
      kind: StoredFileKind.CHALLENGE_STEP_IMAGE,
      isPrimary: true,
    });
  }
}

export async function readChallengeStepImage(challengeId: string, stepKey: string): Promise<{
  buffer: Buffer;
  mimeType: string;
} | null> {
  const step = await prisma.eventChallengeStep.findFirst({
    where: { challengeId, stepKey },
    select: { id: true },
  });
  if (!step) return null;

  const link = await prisma.storedFileLink.findFirst({
    where: {
      ownerType: StoredFileOwnerType.EVENT_CHALLENGE_STEP,
      ownerId: step.id,
      kind: StoredFileKind.CHALLENGE_STEP_IMAGE,
      file: { deletedAt: null },
    },
    orderBy: { createdAt: 'desc' },
    include: { file: { select: { id: true, mimeType: true, deletedAt: true } } },
  });
  if (!link || link.file.deletedAt) return null;

  const buffer = await getStoredFileBufferById(link.fileId);
  if (!buffer) return null;
  return { buffer, mimeType: link.file.mimeType };
}

export async function replaceChallengeStepImage(params: {
  challengeId: string;
  stepKey: string;
  uploadedByUserId: string;
  payload: Buffer;
  mimeType: string;
  originalFileName: string;
}): Promise<void> {
  const mime = params.mimeType.toLowerCase();
  if (!IMAGE_MIMES.has(mime)) {
    throw new Error('UNSUPPORTED_IMAGE');
  }

  const step = await prisma.eventChallengeStep.findFirst({
    where: { challengeId: params.challengeId, stepKey: params.stepKey },
    select: { id: true },
  });
  if (!step) throw new Error('STEP_NOT_FOUND');

  const existing = await prisma.storedFileLink.findMany({
    where: {
      ownerType: StoredFileOwnerType.EVENT_CHALLENGE_STEP,
      ownerId: step.id,
      kind: StoredFileKind.CHALLENGE_STEP_IMAGE,
    },
    select: { id: true },
  });
  for (const link of existing) {
    await unlinkStoredFileLink(link.id);
  }

  const created = await createStoredFile({
    payload: params.payload,
    originalFileName: params.originalFileName || 'step-image',
    mimeType: mime,
    uploadedByUserId: params.uploadedByUserId,
    storageDomain: 'CHALLENGE_STEP_IMAGE',
  });
  await linkStoredFile({
    fileId: created.id,
    ownerType: StoredFileOwnerType.EVENT_CHALLENGE_STEP,
    ownerId: step.id,
    kind: StoredFileKind.CHALLENGE_STEP_IMAGE,
    isPrimary: true,
  });
}
