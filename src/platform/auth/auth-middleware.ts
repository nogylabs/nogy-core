import jwt from 'jsonwebtoken';
import { PrismaClient } from '@prisma/client';
import {
  isAdmin,
  isAdminOrSystemAdmin,
  isSystemAdmin,
} from '../../domains/access-control/policies/index.js';
import { assertCan } from '../authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../authz/workspace-authz.errors.js';
import type { PermissionKey } from '../authz/workspace-authz.types.js';

const prisma = new PrismaClient();

export const authenticateToken = async (req: any, res: any, next: any) => {
  try {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];

    if (!token) {
      return res.status(401).json({
        success: false,
        error: 'Access token required'
      });
    }

    const secret = process.env.JWT_SECRET || 'dev-secret';

    try {
      const decoded = jwt.verify(token, secret) as any;

      const user = await prisma.user.findUnique({
        where: { id: decoded.userId },
        select: {
          id: true,
          email: true,
          globalRole: true,
          emailVerified: true,
          fullName: true,
          isAccountEnabled: true,
        },
      });

      if (!user) {
        return res.status(403).json({
          success: false,
          error: 'User not found'
        });
      }

      if (!user.isAccountEnabled) {
        return res.status(401).json({
          success: false,
          message: 'Account disabled',
          error: 'Account disabled',
        });
      }

      req.user = {
        userId: user.id,
        email: user.email,
        globalRole: user.globalRole,
        emailVerified: user.emailVerified,
        fullName: user.fullName,
      };

      next();
    } catch (err: any) {
      console.log('❌ JWT verification failed:', err.message);
      return res.status(403).json({
        success: false,
        error: 'Invalid or expired token'
      });
    }

  } catch (error) {
    console.error('❌ Authentication error:', error);
    res.status(500).json({
      success: false,
      error: 'Authentication failed'
    });
  }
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
