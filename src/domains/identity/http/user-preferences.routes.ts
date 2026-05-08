import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';

const router = Router();

const MAX_PREFERENCES_BYTES = 128 * 1024;

function ensureV1(value: unknown): any {
  if (!value || typeof value !== 'object') return { version: 1 };
  const v = value as any;
  const version = typeof v.version === 'number' ? v.version : 1;
  if (version > 1) {
    const err: any = new Error('Unsupported preferences version');
    err.code = 'UNSUPPORTED_VERSION';
    err.version = version;
    throw err;
  }
  // v0/v1 both normalize to v1 for MVP0.
  return { ...v, version: 1 };
}

function mergeTopLevelNamespaces(existing: any, incoming: any): any {
  const next = { ...(existing || {}), version: 1 };
  for (const [k, v] of Object.entries(incoming || {})) {
    if (k === 'version') continue;
    if (v === null) delete (next as any)[k];
    else (next as any)[k] = v;
  }
  return next;
}

function assertSizeLimit(preferences: any) {
  const bytes = Buffer.byteLength(JSON.stringify(preferences), 'utf8');
  if (bytes > MAX_PREFERENCES_BYTES) {
    const err: any = new Error('Preferences payload too large');
    err.code = 'PREFERENCES_TOO_LARGE';
    err.bytes = bytes;
    throw err;
  }
}

// GET /api/users/me/preferences
router.get('/me/preferences', authenticateToken, async (req, res) => {
  try {
    const userId = (req as any).user.userId as string;

    const pref = await prisma.userPreference.upsert({
      where: { userId },
      update: {},
      create: { userId, preferences: { version: 1 } },
      select: { preferences: true, updatedAt: true },
    });

    return res.json({ preferences: pref.preferences, updatedAt: pref.updatedAt.toISOString() });
  } catch (error) {
    console.error('User preferences GET error:', error);
    return res.status(500).json({ error: 'Failed to load preferences' });
  }
});

// PATCH /api/users/me/preferences
// Deep-merge top-level namespaces (last-write-wins at namespace level).
router.patch('/me/preferences', authenticateToken, async (req, res) => {
  try {
    const userId = (req as any).user.userId as string;
    const rawIncoming = (req.body as any)?.preferences ?? req.body;

    const incoming = ensureV1(rawIncoming);

    const existing = await prisma.userPreference.findUnique({
      where: { userId },
      select: { preferences: true },
    });

    const next = mergeTopLevelNamespaces(ensureV1(existing?.preferences), incoming);
    assertSizeLimit(next);

    const saved = await prisma.userPreference.upsert({
      where: { userId },
      update: { preferences: next },
      create: { userId, preferences: next },
      select: { preferences: true, updatedAt: true },
    });

    return res.json({ preferences: saved.preferences, updatedAt: saved.updatedAt.toISOString() });
  } catch (error: any) {
    if (error?.code === 'UNSUPPORTED_VERSION') {
      return res.status(400).json({ error: 'Unsupported preferences version', version: error.version });
    }
    if (error?.code === 'PREFERENCES_TOO_LARGE') {
      return res.status(413).json({ error: 'Preferences payload too large', bytes: error.bytes, maxBytes: MAX_PREFERENCES_BYTES });
    }
    console.error('User preferences PATCH error:', error);
    return res.status(500).json({ error: 'Failed to save preferences' });
  }
});

export default router;
