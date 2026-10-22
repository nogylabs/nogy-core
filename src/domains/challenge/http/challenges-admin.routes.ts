import { Router } from 'express';
import { authenticateToken, requireSystemAdmin } from '../../../platform/auth/auth-middleware.js';
import prisma from '../../../platform/persistence/prisma.js';
import { createChallengeWithSteps } from '../services/challenge-join.service.js';
import {
  finishChallenge,
  nextPhase,
  runChallenge,
  startWaiting,
} from '../services/challenge-lifecycle.service.js';
import { getChallengeLiveState } from '../services/challenge-live.service.js';
import { getChallengeResults } from '../services/challenge-results.service.js';
import {
  replaceChallengeStepImage,
  seedChallengeStepImages,
  challengeStepImageFlags,
  readChallengeStepImage,
} from '../services/challenge-step-image.service.js';
import multer from 'multer';
import { getMaxUploadBytes } from '../../activities/attachments/activity-attachment.service.js';

const router = Router();

const uploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: Math.min(getMaxUploadBytes(), 5 * 1024 * 1024) },
});

router.use(authenticateToken, requireSystemAdmin);

router.get('/', async (_req, res) => {
  const items = await prisma.eventChallenge.findMany({
    orderBy: { createdAt: 'desc' },
    include: { workspace: { select: { id: true, name: true } } },
  });
  res.json({ success: true, challenges: items });
});

router.post('/', async (req, res) => {
  try {
    const { code, name, description, workspaceId } = req.body ?? {};
    if (!code || !name || !workspaceId) {
      return res.status(400).json({ success: false, error: 'code, name, workspaceId required' });
    }
    const challenge = await prisma.$transaction((tx) =>
      createChallengeWithSteps(tx, {
        code: String(code).toUpperCase(),
        name: String(name),
        description: description ?? null,
        workspaceId: String(workspaceId),
        createdByUserId: (req as any).user.userId as string,
      }),
    );
    try {
      await seedChallengeStepImages(challenge.id, (req as any).user.userId as string);
    } catch (seedError) {
      console.error('Challenge step image seed failed', seedError);
    }
    res.status(201).json({ success: true, challenge });
  } catch (e) {
    console.error(e);
    res.status(500).json({ success: false, error: 'Failed to create challenge' });
  }
});

router.get('/:id', async (req, res) => {
  const challenge = await prisma.eventChallenge.findUnique({
    where: { id: req.params.id },
    include: { steps: { orderBy: { stepOrder: 'asc' } }, workspace: { select: { name: true } } },
  });
  if (!challenge) return res.status(404).json({ success: false, error: 'Not found' });
  const images = await challengeStepImageFlags(challenge.steps.map((step) => step.id));
  res.json({
    success: true,
    challenge: {
      ...challenge,
      steps: challenge.steps.map((step) => ({ ...step, hasImage: images.has(step.id) })),
    },
  });
});

router.patch('/:id', async (req, res) => {
  const { name, description, workspaceId } = req.body ?? {};
  const challenge = await prisma.eventChallenge.update({
    where: { id: req.params.id },
    data: {
      ...(name != null ? { name: String(name) } : {}),
      ...(description !== undefined ? { description } : {}),
      ...(workspaceId != null ? { workspaceId: String(workspaceId) } : {}),
    },
  });
  res.json({ success: true, challenge });
});

router.delete('/:id', async (req, res) => {
  const existing = await prisma.eventChallenge.findUnique({ where: { id: req.params.id } });
  if (!existing) return res.status(404).json({ success: false, error: 'Not found' });
  if (existing.status !== 'DRAFT') {
    return res.status(400).json({ success: false, error: 'Only DRAFT challenges can be deleted' });
  }
  await prisma.eventChallenge.delete({ where: { id: req.params.id } });
  res.json({ success: true });
});

router.post('/:id/start-waiting', async (req, res) => {
  const challenge = await prisma.$transaction((tx) => startWaiting(tx, req.params.id));
  res.json({ success: true, challenge });
});

router.post('/:id/run', async (req, res) => {
  const challenge = await prisma.$transaction((tx) => runChallenge(tx, req.params.id));
  res.json({ success: true, challenge });
});

router.post('/:id/next-phase', async (req, res) => {
  try {
    const challenge = await prisma.$transaction((tx) => nextPhase(tx, req.params.id));
    res.json({ success: true, challenge });
  } catch {
    res.status(400).json({ success: false, error: 'Cannot advance phase' });
  }
});

router.post('/:id/finish', async (req, res) => {
  const challenge = await prisma.$transaction((tx) => finishChallenge(tx, req.params.id));
  res.json({ success: true, challenge });
});

router.get('/:id/live', async (req, res) => {
  const live = await getChallengeLiveState(req.params.id, true);
  if (!live) return res.status(404).json({ success: false, error: 'Not found' });
  res.json({ success: true, ...live });
});

router.get('/:id/results', async (req, res) => {
  const results = await getChallengeResults(req.params.id);
  if (!results) return res.status(404).json({ success: false, error: 'Not found' });
  res.json({ success: true, ...results });
});

router.get('/:id/steps/:stepKey/image', async (req, res) => {
  const image = await readChallengeStepImage(req.params.id, req.params.stepKey);
  if (!image) return res.status(404).json({ success: false, error: 'Image not found' });
  res.setHeader('Content-Type', image.mimeType);
  res.setHeader('Cache-Control', 'private, max-age=60');
  res.send(image.buffer);
});

router.post('/:id/steps/:stepKey/image', uploadMiddleware.single('file'), async (req, res) => {
  try {
    const file = req.file;
    if (!file || !Buffer.isBuffer(file.buffer)) {
      return res.status(400).json({ success: false, error: 'file field is required' });
    }
    await replaceChallengeStepImage({
      challengeId: req.params.id,
      stepKey: req.params.stepKey,
      uploadedByUserId: (req as any).user.userId as string,
      payload: file.buffer,
      mimeType: file.mimetype || '',
      originalFileName: file.originalname || 'step-image',
    });
    res.json({ success: true });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'UPLOAD_FAILED';
    if (msg === 'STEP_NOT_FOUND') return res.status(404).json({ success: false, error: 'Step not found' });
    if (msg === 'UNSUPPORTED_IMAGE') return res.status(400).json({ success: false, error: 'Unsupported image type' });
    console.error(e);
    res.status(500).json({ success: false, error: 'Failed to replace image' });
  }
});

export default router;
