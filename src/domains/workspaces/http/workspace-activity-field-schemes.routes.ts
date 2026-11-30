import { Router } from 'express';
import { assertWorkspaceReadable } from '../../../platform/authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import { isConfigAssignedToWorkspace } from '../services/workspace-config-edit-authz.service.js';
import {
  ConfigurationSaveConflictError,
  ProtectedConfigurationError,
} from '../services/workspace-config-edit.errors.js';
import {
  loadFieldSchemeConfigurationDetail,
  saveFieldSchemeConfiguration,
} from '../../activity-fields/services/field-scheme-configuration-save.service.js';

const router = Router();

function sendError(
  res: { status: (c: number) => { json: (b: unknown) => void } },
  err: unknown,
): boolean {
  if (err instanceof WorkspaceAuthzError) {
    res.status(err.statusCode).json({ success: false, message: err.message });
    return true;
  }
  if (err instanceof ProtectedConfigurationError) {
    res.status(err.statusCode).json({
      success: false,
      error: err.code,
      message: err.message,
    });
    return true;
  }
  if (err instanceof ConfigurationSaveConflictError) {
    res.status(err.statusCode).json({ success: false, message: err.message });
    return true;
  }
  return false;
}

router.get('/:id/activity-field-schemes/:schemeId', async (req: any, res) => {
  try {
    const workspaceId = req.params.id;
    const schemeId = req.params.schemeId;
    const userId = req.user.userId as string;
    const globalRole = req.user.globalRole as string | undefined;

    await assertWorkspaceReadable(userId, globalRole, workspaceId);

    const assigned = await isConfigAssignedToWorkspace('FIELD_SCHEME', schemeId, workspaceId);
    if (!assigned) {
      return res
        .status(404)
        .json({ success: false, message: 'Field scheme is not assigned to this workspace' });
    }

    const scheme = await loadFieldSchemeConfigurationDetail(schemeId);
    if (!scheme) {
      return res.status(404).json({ success: false, message: 'Field scheme not found' });
    }

    return res.json(scheme);
  } catch (err) {
    if (sendError(res, err)) return;
    console.error('workspace activity-field-scheme GET', err);
    return res.status(500).json({ success: false, message: 'Failed to load field scheme configuration' });
  }
});

router.patch('/:id/activity-field-schemes/:schemeId', async (req: any, res) => {
  try {
    const workspaceId = req.params.id;
    const schemeId = req.params.schemeId;
    const userId = req.user.userId as string;
    const globalRole = req.user.globalRole as string | undefined;

    const { name, description, fields, expectedUpdatedAt } = req.body ?? {};

    if (!Array.isArray(fields)) {
      return res.status(400).json({ success: false, message: 'fields array is required' });
    }
    if (typeof expectedUpdatedAt !== 'string' || !expectedUpdatedAt) {
      return res.status(400).json({ success: false, message: 'expectedUpdatedAt is required' });
    }

    const updated = await saveFieldSchemeConfiguration({
      id: schemeId,
      name,
      description,
      fields,
      expectedUpdatedAt,
      workspaceId,
      actor: { userId, globalRole },
    });

    return res.json(updated);
  } catch (err) {
    if (sendError(res, err)) return;
    console.error('workspace activity-field-scheme PATCH', err);
    return res.status(500).json({ success: false, message: 'Failed to save field scheme configuration' });
  }
});

export default router;