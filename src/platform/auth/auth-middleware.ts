import jwt from 'jsonwebtoken';
import {
  isAdmin,
  isAdminOrSystemAdmin,
  isSystemAdmin,
} from '../../domains/access-control/policies/index.js';
import { assertCan } from '../authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../authz/workspace-authz.errors.js';
import type { PermissionKey } from '../authz/workspace-authz.types.js';
import prisma from '../persistence/prisma.js';
import {
  assertUserMayAuthenticate,
  attachAuthenticatedUser,
  loadUserForAuth,
  toReqUser,
} from './authenticated-user.js';
import { isPersonalAccessToken } from './personal-access-token.crypto.js';
import { authenticateWithPersonalAccessToken } from './personal-access-token.service.js';
import {
  clearPatAuthFailures,
  getClientIp,
  isPatAuthRateLimited,
  recordPatAuthFailure,
} from './pat-auth-rate-limit.js';

/**
 * HTTP auth semantics (session JWT):
 * - 401 Unauthorized = authentication failure (identity unknown or session invalid)
 * - 403 Forbidden = authorization failure (identity known, action denied)
 *
 * See NG-724-P5-C. Broader middleware audit: follow_up.audit_auth_semantics.
 */

function extractBearerToken(req: { headers?: Record<string, string | string[] | undefined> }): string | null {
  const authHeader = req.headers?.['authorization'];
  if (!authHeader || typeof authHeader !== 'string') {
    return null;
  }
  const parts = authHeader.split(' ');
  if (parts.length !== 2 || parts[0] !== 'Bearer') {
    return null;
  }
  return parts[1] || null;
}

async function authenticateJwtBearer(req: any, res: any, token: string): Promise<boolean> {
  const secret = process.env.JWT_SECRET || 'dev-secret';

  try {
    const decoded = jwt.verify(token, secret) as { userId?: string };
    if (!decoded.userId) {
      res.status(401).json({ success: false, error: 'Invalid or expired token' });
      return false;
    }

    const user = await loadUserForAuth(decoded.userId);
    if (!user) {
      res.status(401).json({ success: false, error: 'User not found' });
      return false;
    }

    const authGate = assertUserMayAuthenticate(user.lifecycleStatus);
    if (!authGate.ok) {
      res.status(401).json({
        success: false,
        message: authGate.message,
        error: authGate.message,
      });
      return false;
    }

    attachAuthenticatedUser(req, toReqUser(user), 'jwt');
    return true;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'verify failed';
    console.log('❌ JWT verification failed:', message);
    res.status(401).json({ success: false, error: 'Invalid or expired token' });
    return false;
  }
}

async function authenticatePatBearer(req: any, res: any, token: string): Promise<boolean> {
  const ip = getClientIp(req);

  if (isPatAuthRateLimited(ip)) {
    res.status(429).json({ success: false, error: 'Too many authentication attempts' });
    return false;
  }

  const result = await authenticateWithPersonalAccessToken(token);
  if (!result) {
    recordPatAuthFailure(ip);
    res.status(401).json({ success: false, error: 'Invalid or expired token' });
    return false;
  }

  clearPatAuthFailures(ip);
  attachAuthenticatedUser(req, result.user, 'pat');
  return true;
}

export const authenticateToken = async (req: any, res: any, next: any) => {
  try {
    const token = extractBearerToken(req);
    if (!token) {
      return res.status(401).json({
        success: false,
        error: 'Access token required',
      });
    }

    const ok = isPersonalAccessToken(token)
      ? await authenticatePatBearer(req, res, token)
      : await authenticateJwtBearer(req, res, token);

    if (ok) {
      next();
    }
  } catch (error) {
    console.error('❌ Authentication error:', error);
    res.status(500).json({
      success: false,
      error: 'Authentication failed',
    });
  }
};

/** Token management routes require session JWT — not PAT (NG-703). */
export const requireSessionJwt = (req: any, res: any, next: any) => {
  if (!req.user) {
    return res.status(401).json({ success: false, error: 'Authentication required' });
  }
  if (req.authMethod !== 'jwt') {
    return res.status(403).json({
      success: false,
      error: 'Session login required for this operation',
    });
  }
  next();
};

export const requireSystemAdmin = (req: any, res: any, next: any) => {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      error: 'Authentication required'
    });
  }

  if (!isSystemAdmin(req.user.globalRole)) {
    return res.status(403).json({
      success: false,
      error: 'System Administrator access required'
    });
  }

  next();
};

export const requireAdminOrSystemAdmin = (req: any, res: any, next: any) => {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      error: 'Authentication required'
    });
  }

  if (!isAdminOrSystemAdmin(req.user.globalRole)) {
    return res.status(403).json({
      success: false,
      error: 'Administrator access required'
    });
  }

  next();
};

export const requireAdminReadOnlyOrSystemAdmin = (req: any, res: any, next: any) => {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      error: 'Authentication required'
    });
  }

  if (!isAdminOrSystemAdmin(req.user.globalRole)) {
    return res.status(403).json({
      success: false,
      error: 'Administrator access required'
    });
  }

  req.isReadOnly = isAdmin(req.user.globalRole);
  next();
};

export const requireWorkspaceAccess = (accessLevel: 'read' | 'write') => {
  return async (req: any, res: any, next: any) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        error: 'Authentication required'
      });
    }

    if (isSystemAdmin(req.user.globalRole)) {
      return next();
    }

    next();
  };
};

async function resolveWorkspaceIdForBoardOrBody(req: any): Promise<string | null> {
  const fromBody = req.body?.workspaceId;
  const fromQuery = req.query?.workspaceId;
  const fromParamsWs = req.params?.workspaceId;
  if (typeof fromBody === 'string' && fromBody) return fromBody;
  if (typeof fromQuery === 'string' && fromQuery) return fromQuery;
  if (typeof fromParamsWs === 'string' && fromParamsWs) return fromParamsWs;
  const boardId = req.params?.id;
  if (typeof boardId === 'string' && boardId) {
    const board = await prisma.board.findUnique({
      where: { id: boardId },
      select: { workspaceId: true },
    });
    if (board) return board.workspaceId;
  }
  return null;
}

/** NG-044 — workspace-derived permission (path/body/query + board :id). */
export const requireWorkspacePermission = (permission: PermissionKey) => {
  return async (req: any, res: any, next: any) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        error: 'Authentication required',
      });
    }

    try {
      const workspaceId = await resolveWorkspaceIdForBoardOrBody(req);
      if (!workspaceId) {
        return res.status(400).json({
          success: false,
          error: 'Workspace context required',
        });
      }
      await assertCan(req.user.userId, req.user.globalRole, workspaceId, permission, {
        directResource: true,
      });
      next();
    } catch (e) {
      if (e instanceof WorkspaceAuthzError) {
        return res.status(e.statusCode).json({
          success: false,
          error: e.message,
        });
      }
      console.error('requireWorkspacePermission error:', e);
      return res.status(500).json({ success: false, error: 'Authorization failed' });
    }
  };
};

/** @deprecated name — NG-044 uses matrix MANAGE_BOARDS via requireWorkspacePermission. */
export const requireWorkspaceAdminOrSystemAdmin = () => requireWorkspacePermission('MANAGE_BOARDS');
