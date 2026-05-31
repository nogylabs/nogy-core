import { Router } from 'express';
import { assertWorkspaceReadable } from '../../../platform/authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import { parseCsv } from '../../search/shared/query-params.js';
import { resolveAssigneeReporterFiltersFromRequest } from '../../search/shared/resolve-viewer-user-filter-ids.js';
import {
  searchActivityIdsInWorkspace,
  MIN_TEXT_QUERY_LEN,
} from '../../search/services/activity-fts-engine.service.js';

const router = Router();

function sendAuthz(res: any, err: unknown): boolean {
  if (err instanceof WorkspaceAuthzError) {
    res.status(err.statusCode).json({ success: false, message: err.message });
    return true;
  }
  return false;
}

/** NG-605-P2: FTS-backed activity id set for board toolbar search (Kanban + Scrum sprint). */
router.get('/:id/activities/search-match-ids', async (req: any, res) => {
  try {
    const { id: workspaceId } = req.params;
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';

    try {
      await assertWorkspaceReadable(req.user.userId, req.user.globalRole, workspaceId);
    } catch (err) {
      if (sendAuthz(res, err)) return;
      throw err;
    }

    if (q.length < MIN_TEXT_QUERY_LEN) {
      return res.json({ ids: [] });
    }

    const { assigneeIds, reporterIds } = resolveAssigneeReporterFiltersFromRequest(req, req.user.userId);
    const typeKeys = parseCsv(req.query.typeKeys);
    const statusKeys = parseCsv(req.query.statusKeys);

    const ids = await searchActivityIdsInWorkspace({
      workspaceId,
      q,
      assigneeIds,
      reporterIds,
      typeKeys,
      statusKeys,
    });

    return res.json({ ids });
  } catch (error) {
    console.error('Activity search-match-ids error:', error);
    return res.status(500).json({ error: 'Failed to resolve search match ids' });
  }
});

export default router;
