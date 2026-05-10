import jwt from 'jsonwebtoken';
import { PrismaClient } from '@prisma/client';
import {
  isAdmin,
  isAdminOrSystemAdmin,
  isSystemAdmin,
} from '../../domains/access-control/policies/index.js';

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
        },
      });

      if (!user) {
        return res.status(403).json({
          success: false,
          error: 'User not found'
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

export const requireWorkspaceAdminOrSystemAdmin = () => {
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

    if (isAdmin(req.user.globalRole)) {
      return next();
    }

    const workspaceId = req.body?.workspaceId || req.query?.workspaceId || req.params?.workspaceId;

    if (!workspaceId) {
      if (req.params?.id) {
        const board = await prisma.board.findUnique({
          where: { id: req.params.id },
          select: { workspaceId: true },
        });
        if (board) {
          const membership = await prisma.workspaceMembership.findFirst({
            where: {
              workspaceId: board.workspaceId,
              userId: req.user.userId,
              role: 'MANAGER',
            },
          });
          if (membership) {
            return next();
          }
        }
      }
      return res.status(403).json({
        success: false,
        error: 'Workspace administrator access required'
      });
    }

    const membership = await prisma.workspaceMembership.findFirst({
      where: {
        workspaceId,
        userId: req.user.userId,
        role: 'MANAGER',
      },
    });

    if (!membership) {
      return res.status(403).json({
        success: false,
        error: 'Workspace administrator access required'
      });
    }

    next();
  };
};
