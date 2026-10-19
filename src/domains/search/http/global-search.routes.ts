import { Router } from 'express';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import {
  GLOBAL_SEARCH_ACTIVITIES_LIMIT,
  GLOBAL_SEARCH_WIKI_LIMIT,
  runGlobalSearch,
} from '../services/global-search.service.js';

const router = Router();

function clampLimit(raw: unknown, max: number): number {
  if (raw === undefined || raw === '') return max;
  const n = typeof raw === 'string' ? parseInt(raw, 10) : Number(raw);
  if (!Number.isFinite(n) || n < 1) return max;
  return Math.min(max, Math.floor(n));
}

// NG-605-P2: cross-workspace quick-find (activities + wiki, fixed 5+5 caps).
router.get('/', authenticateToken, async (req, res) => {
  try {
    const userId = (req as any).user.userId as string;
    const globalRole = (req as any).user.globalRole as string | undefined;
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';

    if (q.length < 2) {
      return res.status(400).json({ error: 'Query must be at least 2 characters' });
    }

    const activitiesLimit = clampLimit(req.query.activitiesLimit, GLOBAL_SEARCH_ACTIVITIES_LIMIT);
    const wikiLimit = clampLimit(req.query.wikiLimit, GLOBAL_SEARCH_WIKI_LIMIT);

    const result = await runGlobalSearch({ userId, globalRole, q });

    return res.json({
      activities: result.activities.slice(0, activitiesLimit),
      wikiPages: result.wikiPages.slice(0, wikiLimit),
    });
  } catch (error) {
    console.error('Global search error:', error);
    return res.status(500).json({ error: 'Global search failed' });
  }
});

export default router;
