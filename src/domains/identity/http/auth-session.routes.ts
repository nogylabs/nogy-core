import { Router } from 'express';
import multer from 'multer';
import jwt from 'jsonwebtoken';
import { StoredFileKind, StoredFileOwnerType } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { getMaxUploadBytes } from '../../activities/attachments/activity-attachment.service.js';
import {
  createStoredFile,
  getStoredFileBufferById,
  linkStoredFile,
  unlinkStoredFileLink,
} from '../../../platform/storage/stored-file.service.js';
import { getStorageAdapter } from '../../../platform/storage/storage.service.js';

const router = Router();

const AVATAR_MIMES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);

const uploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: Math.min(getMaxUploadBytes(), 5 * 1024 * 1024) },
});

async function loadUserAvatarSummary(userId: string): Promise<{
  avatarFileId: string | null;
  avatarUrl: string | null;
}> {
  const link = await prisma.storedFileLink.findFirst({
    where: {
      ownerType: StoredFileOwnerType.USER,
      ownerId: userId,
      kind: StoredFileKind.AVATAR,
    },
    orderBy: { createdAt: 'desc' },
    select: { fileId: true },
  });
  if (!link) {
    return { avatarFileId: null, avatarUrl: null };
  }
  return {
    avatarFileId: link.fileId,
    avatarUrl: `/api/auth/me/avatar?v=${encodeURIComponent(link.fileId)}`,
  };
}

// Login endpoint - authenticates user via INTERNAL directory
router.post('/login', async (req, res) => {
  const { email, password } = req.body as { email?: string; password?: string };
  if (!email || !password) {
    return res.status(400).json({ success: false, message: 'Email and password are required' });
  }

  try {
    const { default: bcrypt } = await import('bcrypt');

    const user = await prisma.user.findUnique({
      where: { email },
      include: {
        directoryAccounts: {
          where: { isActive: true },
          include: { directory: true },
        },
      },
    });

    if (!user) {
      return res.status(401).json({ success: false, message: 'Invalid email or password' });
    }

    const internalAccount = user.directoryAccounts.find(
      (acc: any) => acc.directory.type === 'INTERNAL' && acc.directory.isActive
    );

    if (!internalAccount || !user.password) {
      return res.status(401).json({ success: false, message: 'Invalid email or password' });
    }

    const passwordValid = await bcrypt.compare(password, user.password);
    if (!passwordValid) {
      return res.status(401).json({ success: false, message: 'Invalid email or password' });
    }

    if (!user.isAccountEnabled) {
      return res.status(401).json({ success: false, message: 'Account disabled' });
    }

    const secret = process.env.JWT_SECRET || 'dev-secret';
    const token = jwt.sign(
      { userId: user.id, email: user.email, globalRole: user.globalRole },
      secret,
      { expiresIn: '48h' }
    );

    return res.json({
      success: true,
      message: 'Login successful',
      token,
      user: {
        id: user.id,
        email: user.email,
        globalRole: user.globalRole,
        emailVerified: user.emailVerified,
      },
    });
  } catch (error) {
    console.error('Login error:', error);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

router.get('/validate-token/:token', async (req, res) => {
  try {
    const { token } = req.params;

    const passwordToken = await prisma.passwordToken.findFirst({
      where: {
        token,
        purpose: 'ACCOUNT_ACTIVATION',
        used: false,
        expiresAt: { gte: new Date() },
      },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            password: true,
          },
        },
      },
    });

    if (!passwordToken) {
      return res.status(400).json({
        success: false,
        message: 'Invalid or expired activation token',
      });
    }

    res.json({
      success: true,
      email: passwordToken.user.email,
      hasPassword: !!passwordToken.user.password,
    });
  } catch (error) {
    console.error('Validate token error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

router.get('/validate-reset-token/:token', async (req, res) => {
  try {
    const { token } = req.params;

    const passwordToken = await prisma.passwordToken.findFirst({
      where: {
        token,
        purpose: 'PASSWORD_RESET',
        used: false,
        expiresAt: { gte: new Date() },
      },
      include: {
        user: {
          select: {
            id: true,
            email: true,
          },
        },
      },
    });

    if (!passwordToken) {
      return res.status(400).json({
        success: false,
        message: 'Invalid or expired reset token',
      });
    }

    res.json({
      success: true,
      email: passwordToken.user.email,
    });
  } catch (error) {
    console.error('Validate reset token error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

router.get('/me', authenticateToken, async (req: any, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.userId },
      select: {
        id: true,
        email: true,
        fullName: true,
        timezone: true,
        emailVerified: true,
        globalRole: true,
        isAccountEnabled: true,
        createdAt: true,
        updatedAt: true,
        directoryAccounts: {
          include: {
            directory: {
              select: {
                type: true,
              },
            },
          },
        },
      },
    });

    if (!user) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }

    const directoryType = user.directoryAccounts[0]?.directory?.type || 'INTERNAL';
    const avatar = await loadUserAvatarSummary(user.id);

    res.json({
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      timezone: user.timezone,
      emailVerified: user.emailVerified,
      globalRole: user.globalRole,
      isAccountEnabled: user.isAccountEnabled,
      directoryType,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
      avatarFileId: avatar.avatarFileId,
      avatarUrl: avatar.avatarUrl,
    });
  } catch (error) {
    console.error('Get current user error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

router.patch('/me', authenticateToken, async (req: any, res) => {
  try {
    const { fullName, timezone } = req.body as {
      fullName?: string;
      timezone?: string;
    };

    const updateData: { fullName?: string | null; timezone?: string } = {};
    if (fullName !== undefined) updateData.fullName = fullName;
    if (timezone !== undefined && timezone) updateData.timezone = timezone;

    await prisma.user.update({
      where: { id: req.user.userId },
      data: updateData,
    });

    const user = await prisma.user.findUnique({
      where: { id: req.user.userId },
      select: {
        id: true,
        email: true,
        fullName: true,
        timezone: true,
        globalRole: true,
        emailVerified: true,
        isAccountEnabled: true,
        createdAt: true,
        updatedAt: true,
        directoryAccounts: {
          include: {
            directory: { select: { type: true } },
          },
        },
      },
    });

    if (!user) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }

    const directoryType = user.directoryAccounts[0]?.directory?.type || 'INTERNAL';
    const avatar = await loadUserAvatarSummary(user.id);

    res.json({
      success: true,
      message: 'Profile updated',
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        timezone: user.timezone,
        globalRole: user.globalRole,
        emailVerified: user.emailVerified,
        isAccountEnabled: user.isAccountEnabled,
        directoryType,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
        avatarFileId: avatar.avatarFileId,
        avatarUrl: avatar.avatarUrl,
      },
    });
  } catch (error) {
    console.error('Update profile error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

router.get('/me/workspaces', authenticateToken, async (req: any, res) => {
  try {
    const userId = req.user.userId as string;
    const rows = await prisma.workspaceMembership.findMany({
      where: { userId },
      include: {
        workspace: {
          select: {
            id: true,
            name: true,
            slug: true,
            ownerUserId: true,
            owner: { select: { id: true, email: true, fullName: true } },
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });

    function ownerLabel(owner: { email: string; fullName: string | null }): string {
      const n = owner.fullName?.trim();
      return n || owner.email;
    }

    function roleLabel(ws: { ownerUserId: string }, membershipRole: string): string {
      if (ws.ownerUserId === userId) return 'Owner';
      if (membershipRole === 'MANAGER') return 'Manager';
      if (membershipRole === 'GUEST') return 'Guest';
      return 'Member';
    }

    res.json({
      workspaces: rows.map((m) => ({
        workspaceId: m.workspace.id,
        key: m.workspace.slug,
        name: m.workspace.name,
        ownerLabel: ownerLabel(m.workspace.owner),
        roleLabel: roleLabel(m.workspace, m.role),
        joinedAt: m.createdAt.toISOString(),
      })),
    });
  } catch (error) {
    console.error('List me workspaces error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

router.get('/me/avatar', authenticateToken, async (req: any, res) => {
  try {
    const userId = req.user.userId as string;
    const v = typeof req.query.v === 'string' ? req.query.v : undefined;

    const link = await prisma.storedFileLink.findFirst({
      where: {
        ownerType: StoredFileOwnerType.USER,
        ownerId: userId,
        kind: StoredFileKind.AVATAR,
      },
      orderBy: { createdAt: 'desc' },
      include: {
        file: {
          select: {
            id: true,
            mimeType: true,
            originalFileName: true,
            deletedAt: true,
            updatedAt: true,
            checksumSha256: true,
          },
        },
      },
    });

    if (!link?.file || link.file.deletedAt) {
      return res.status(404).end();
    }

    if (v && v !== link.fileId) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(404).json({ error: 'avatar_version_mismatch' });
    }

    const inm = req.headers['if-none-match'];
    const etag = `"${link.file.checksumSha256}"`;
    if (inm === etag) {
      res.status(304).end();
      return;
    }

    const buf = await getStoredFileBufferById(link.fileId);
    if (!buf) {
      return res.status(404).end();
    }

    res.setHeader('Content-Type', link.file.mimeType || 'application/octet-stream');
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'private, max-age=3600, stale-while-revalidate=86400');
    res.send(buf);
  } catch (error) {
    console.error('Get me avatar error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

router.post(
  '/me/avatar',
  authenticateToken,
  (req, res, next) => {
    uploadMiddleware.single('file')(req, res, (err) => {
      if (err) {
        const max = Math.min(getMaxUploadBytes(), 5 * 1024 * 1024);
        if ((err as any).code === 'LIMIT_FILE_SIZE') {
          return res.status(413).json({ error: `File too large (max ${max} bytes)` });
        }
        console.error('Avatar upload middleware error:', err);
        return res.status(400).json({ error: 'Invalid upload' });
      }
      next();
    });
  },
  async (req: any, res) => {
    try {
      const userId = req.user.userId as string;
      const file = req.file as Express.Multer.File | undefined;
      if (!file || !Buffer.isBuffer(file.buffer)) {
        return res.status(400).json({ error: 'file field is required' });
      }

      const mime = (file.mimetype || '').toLowerCase();
      if (!AVATAR_MIMES.has(mime)) {
        return res.status(400).json({ error: 'Unsupported image type' });
      }

      const existing = await prisma.storedFileLink.findFirst({
        where: {
          ownerType: StoredFileOwnerType.USER,
          ownerId: userId,
          kind: StoredFileKind.AVATAR,
        },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          file: { select: { storageKey: true } },
        },
      });

      if (existing) {
        await unlinkStoredFileLink(existing.id);
        try {
          await getStorageAdapter().deleteObject(existing.file.storageKey);
        } catch (e) {
          console.warn('Avatar replace: delete old object failed', e);
        }
      }

      const originalName = file.originalname?.trim() || 'avatar';
      const created = await createStoredFile({
        payload: file.buffer,
        originalFileName: originalName,
        mimeType: mime,
        uploadedByUserId: userId,
        personalAvatarUserId: userId,
      });

      await linkStoredFile({
        fileId: created.id,
        ownerType: StoredFileOwnerType.USER,
        ownerId: userId,
        kind: StoredFileKind.AVATAR,
      });

      const avatar = await loadUserAvatarSummary(userId);
      return res.status(201).json({
        avatarFileId: avatar.avatarFileId,
        avatarUrl: avatar.avatarUrl,
      });
    } catch (error) {
      console.error('Post me avatar error:', error);
      res.status(500).json({ success: false, error: 'Internal server error' });
    }
  }
);

router.delete('/me/avatar', authenticateToken, async (req: any, res) => {
  try {
    const userId = req.user.userId as string;
    const existing = await prisma.storedFileLink.findFirst({
      where: {
        ownerType: StoredFileOwnerType.USER,
        ownerId: userId,
        kind: StoredFileKind.AVATAR,
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        file: { select: { storageKey: true } },
      },
    });

    if (!existing) {
      return res.json({ success: true, removed: false });
    }

    await unlinkStoredFileLink(existing.id);
    try {
      await getStorageAdapter().deleteObject(existing.file.storageKey);
    } catch (e) {
      console.warn('Avatar delete: storage delete failed', e);
    }

    return res.json({ success: true, removed: true });
  } catch (error) {
    console.error('Delete me avatar error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

router.post('/me/change-password', authenticateToken, async (req: any, res) => {
  try {
    const { currentPassword, newPassword, confirmPassword } = req.body as {
      currentPassword?: string;
      newPassword?: string;
      confirmPassword?: string;
    };

    if (!currentPassword) {
      return res.status(400).json({ success: false, message: 'Current password is required' });
    }
    if (!newPassword || !confirmPassword) {
      return res.status(400).json({ success: false, message: 'Password and confirmation are required' });
    }
    if (newPassword !== confirmPassword) {
      return res.status(400).json({ success: false, message: 'Passwords do not match' });
    }

    if (newPassword.length < 8) {
      return res.status(400).json({ success: false, message: 'Password must be at least 8 characters long' });
    }
    if (!/[a-z]/.test(newPassword)) {
      return res.status(400).json({ success: false, message: 'Password must contain at least one lowercase letter' });
    }
    if (!/[A-Z]/.test(newPassword)) {
      return res.status(400).json({ success: false, message: 'Password must contain at least one uppercase letter' });
    }
    if (!/[0-9]/.test(newPassword)) {
      return res.status(400).json({ success: false, message: 'Password must contain at least one number' });
    }
    if (!/[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(newPassword)) {
      return res.status(400).json({ success: false, message: 'Password must contain at least one special character' });
    }

    const { default: bcrypt } = await import('bcrypt');

    const user = await prisma.user.findUnique({
      where: { id: req.user.userId },
      select: { id: true, password: true },
    });

    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    if (!user.password) {
      return res.status(400).json({
        success: false,
        message: 'Password change is not available for this account type',
      });
    }

    const currentOk = await bcrypt.compare(currentPassword, user.password);
    if (!currentOk) {
      return res.status(400).json({ success: false, message: 'Current password is incorrect' });
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);
    await prisma.user.update({
      where: { id: user.id },
      data: { password: hashedPassword },
    });

    return res.json({ success: true, message: 'Password updated' });
  } catch (error) {
    console.error('Change password error:', error);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

export default router;
