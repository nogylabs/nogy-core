import { Router } from 'express';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import prisma from '../../../platform/persistence/prisma.js';
import { publishPlatformEvent } from '../../../platform/events/platform-event.service.js';
import { PLATFORM_EVENT_TYPES } from '../../../platform/events/platform-events.catalog.js';
import { joinChallengeByToken } from '../services/challenge-join.service.js';
import { getChallengeLiveState, getParticipantMyState } from '../services/challenge-live.service.js';
import { getChallengeResults } from '../services/challenge-results.service.js';
import { readChallengeStepImage } from '../services/challenge-step-image.service.js';

const router = Router();

router.post('/join-by-token/:joinToken', authenticateToken, async (req, res) => {
  try {
    const result = await prisma.$transaction((tx) =>
      joinChallengeByToken(tx, req.params.joinToken, (req as any).user.userId as string),
    );
    res.json({ success: true, challengeId: result.challenge.id, participantId: result.participant.id });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'JOIN_FAILED';
    if (msg === 'CHALLENGE_NOT_FOUND') {
      return res.status(404).json({ success: false, error: 'Challenge not found' });
    }
    if (msg === 'CHALLENGE_NOT_JOINABLE') {
      return res.status(400).json({ success: false, error: 'Challenge is not open for joining' });
    }
    console.error(e);
    res.status(500).json({ success: false, error: 'Join failed' });
  }
});

router.get('/:id/queue', authenticateToken, async (req, res) => {
  const live = await getChallengeLiveState(req.params.id);
  if (!live) return res.status(404).json({ success: false, error: 'Not found' });
  res.json({ success: true, ...live });
});

router.get('/:id/live', authenticateToken, async (req, res) => {
  const live = await getChallengeLiveState(req.params.id);
  if (!live) return res.status(404).json({ success: false, error: 'Not found' });
  res.json({ success: true, ...live });
});

router.get('/:id/steps/:stepKey/image', authenticateToken, async (req, res) => {
  const image = await readChallengeStepImage(req.params.id, req.params.stepKey);
  if (!image) return res.status(404).json({ success: false, error: 'Image not found' });
  res.setHeader('Content-Type', image.mimeType);
  res.setHeader('Cache-Control', 'private, max-age=60');
  res.send(image.buffer);
});

router.get('/:id/my-state', authenticateToken, async (req, res) => {
  const state = await getParticipantMyState(req.params.id, (req as any).user.userId as string);
  if (!state) return res.status(404).json({ success: false, error: 'Not a participant' });
  res.json({ success: true, ...state });
});

router.get('/:id/results', authenticateToken, async (req, res) => {
  const results = await getChallengeResults(req.params.id);
  if (!results) return res.status(404).json({ success: false, error: 'Not found' });
  res.json({ success: true, ...results });
});

router.post('/:id/cta', authenticateToken, async (req, res) => {
  const { ctaKey } = req.body ?? {};
  if (!ctaKey) return res.status(400).json({ success: false, error: 'ctaKey required' });
  const challenge = await prisma.eventChallenge.findUnique({ where: { id: req.params.id } });
  if (!challenge) return res.status(404).json({ success: false, error: 'Not found' });

  await prisma.$transaction((tx) =>
    publishPlatformEvent(tx, {
      eventType: PLATFORM_EVENT_TYPES.CHALLENGE_CTA_CLICKED,
      actorUserId: (req as any).user.userId as string,
      workspaceId: challenge.workspaceId,
      entityType: 'challenge',
      entityId: challenge.id,
      sourceType: 'UI',
      source: 'challenge.cta.click',
      metadata: { challengeId: challenge.id, ctaKey: String(ctaKey) },
    }),
  );

  res.json({ success: true });
});

export default router;
