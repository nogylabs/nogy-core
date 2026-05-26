import { Router } from 'express';
import bcrypt from 'bcrypt';
import prisma from '../../../platform/persistence/prisma.js';
import { loadAvatarMetaByUserIds, toUserLiteDto } from '../user-avatar-enrichment.service.js';
import { sendActivationEmail, sendPasswordResetEmail } from '../../../platform/email/email.service.js';
import { deleteSystemUser } from '../core/system-user-delete.service.js';
import { authenticateToken, requireSystemAdmin, requireAdminOrSystemAdmin } from '../../../platform/auth/auth-middleware.js';
import settingsRoutes from './system-settings.routes.js';
import smtpRoutes from './system-smtp.routes.js';
import systemNotificationRoutes from '../../notifications/http/system-notification.routes.js';
import systemNotificationJobsRoutes from '../../notifications/http/system-notification-jobs.routes.js';
import systemNotificationPolicyRoutes from '../../notifications/http/system-notification-policy.routes.js';
import systemWorkspaceNotificationDefaultsRoutes from '../../notifications/http/system-workspace-notification-defaults.routes.js';
import systemPrioritySchemeRoutes from '../../priorities/http/system-priority-scheme.routes.js';

const router = Router();

// Mount settings sub-routers (smtp first to avoid prefix collision)
router.use('/settings/smtp', smtpRoutes);
router.use('/settings', settingsRoutes);
router.use('/notifications', systemNotificationRoutes);
router.use('/notifications', systemNotificationJobsRoutes);
router.use('/notification-policy', systemNotificationPolicyRoutes);
router.use('/workspace-notification-defaults', systemWorkspaceNotificationDefaultsRoutes);
router.use('/priority-scheme', systemPrioritySchemeRoutes);

// Users - List users (SYSADMIN full, ADMIN self + same-domain)
// GET /api/system/users - List users
router.get('/users', authenticateToken, requireAdminOrSystemAdmin, async (req, res) => {
  try {
    const current = (req as any).user as { email: string; globalRole: string };

    const select = {
      id: true,
      email: true,
      emailVerified: true,
      globalRole: true,
      createdAt: true,
      updatedAt: true,
      fullName: true,
      isAccountEnabled: true,
    } as const;

    let users;
    if (current.globalRole === 'SYSTEM_ADMIN') {
      users = await prisma.user.findMany({ select, orderBy: { createdAt: 'desc' } });
    } else {
      // ADMIN: self + same-domain (read-only)
      const domain = current.email.split('@')[1]?.toLowerCase();
      users = await prisma.user.findMany({
        where: {
          OR: [
            { email: current.email },
            ...(domain ? [{ email: { endsWith: `@${domain}` } }] : []),
          ],
        },
        select,
        orderBy: { createdAt: 'desc' },
      });
    }

    const avatarByUserId = await loadAvatarMetaByUserIds(users.map((u) => u.id));
    const enriched = users.map((u) => {
      const lite = toUserLiteDto({ id: u.id, email: u.email, fullName: u.fullName }, avatarByUserId);
      return {
        ...u,
        avatarFileId: lite.avatarFileId,
        avatarVersion: lite.avatarVersion,
        avatarUrl: lite.avatarUrl,
      };
    });

    res.json(enriched);
  } catch (error) {
    console.error('Get users error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// GET /api/system/users/:id/usage - Usage counts for delete warnings
router.get('/users/:id/usage', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { id } = req.params;

    const [reported, assigned, created] = await Promise.all([
      prisma.activity.count({ where: { reporterId: id } }),
      prisma.activity.count({ where: { assigneeId: id } }),
      prisma.activity.count({ where: { creatorId: id } }),
    ]);

    return res.json({
      reportedActivities: reported,
      assignedActivities: assigned,
      createdActivities: created,
    });
  } catch (error) {
    console.error('Get user usage error:', error);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// POST /api/system/users - Create user
router.post('/users', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { email, fullName, password, globalRole, sendEmail } = req.body as {
      email?: string;
      fullName?: string;
      password?: string;
      globalRole?: string;
      sendEmail?: boolean;
    };

    if (!email) {
      return res.status(400).json({ success: false, message: 'Email is required' });
    }

    // Check if user already exists
    const existing = await prisma.user.findUnique({
      where: { email },
    });

    if (existing) {
      return res.status(409).json({ success: false, message: 'User with this email already exists' });
    }

    // Hash password if provided
    let hashedPassword: string | null = null;
    if (password) {
      hashedPassword = await bcrypt.hash(password, 10);
    }

    // Get default INTERNAL directory
    const localDir = await prisma.directory.findFirst({
      where: { type: 'INTERNAL', isDefault: true },
    });

    if (!localDir) {
      return res.status(500).json({ success: false, message: 'Default directory not found' });
    }

    // Get system default timezone
    const timezoneSettings = await prisma.instanceSettings.findUnique({
      where: { id: 'INSTANCE' },
      select: { defaultTimezone: true },
    });
    const defaultTimezone = timezoneSettings?.defaultTimezone || 'UTC';

    // Create user
    const user = await prisma.user.create({
      data: {
        email,
        fullName: fullName || null,
        timezone: defaultTimezone,
        password: hashedPassword,
        emailVerified: password ? true : false,
        globalRole: (globalRole === 'SYSTEM_ADMIN' ? 'SYSTEM_ADMIN' : globalRole === 'ADMIN' ? 'ADMIN' : 'USER') as any,
      },
    });

    // Create directory account
    await prisma.userDirectoryAccount.create({
      data: {
        userId: user.id,
        directoryId: localDir.id,
        username: email,
        isActive: true,
      },
    });

    // If no password provided OR sendEmail is requested, create activation token
    let emailSent = false;
    let settings = null;
    if (!password || sendEmail) {
      settings = await prisma.instanceSettings.findUnique({
        where: { id: 'INSTANCE' },
        select: { passwordTokenTTLHours: true, smtpEnabled: true },
      });

      const tokenTTLHours = settings?.passwordTokenTTLHours || 48;
      const token = Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
      const expiresAt = new Date();
      expiresAt.setHours(expiresAt.getHours() + tokenTTLHours);

      await prisma.passwordToken.create({
        data: {
          userId: user.id,
          token,
          purpose: 'ACCOUNT_ACTIVATION',
          expiresAt,
          used: false,
        },
      });

      // Send activation email if sendEmail is requested AND SMTP is enabled
      if (sendEmail && settings?.smtpEnabled) {
        console.log(`[INFO] Activation token generated for ${email}: ${token} (expires in ${tokenTTLHours}h)`);
        console.log(`[EMAIL] Sending activation email to ${email}...`);
        
        emailSent = await sendActivationEmail(email, token, tokenTTLHours);
        
        if (emailSent) {
          console.log(`[EMAIL] Activation email sent successfully to ${email}`);
        } else {
          console.warn(`[EMAIL] Failed to send activation email to ${email} - token is still valid for ${tokenTTLHours}h`);
        }
      } else if (sendEmail && !settings?.smtpEnabled) {
        console.warn(`[EMAIL] Email invitation requested but SMTP is not enabled for ${email}`);
        const frontendUrl = process.env.FRONTEND_URL;
        if (frontendUrl) {
          console.log(`[INFO] Activation link: ${frontendUrl}/activate/${token}`);
        } else {
          console.log(`[INFO] Activation path: /activate/${token}`);
        }
      } else {
        console.log(`[INFO] Activation token generated for ${email}: ${token} (expires in ${tokenTTLHours}h)`);
        const frontendUrl = process.env.FRONTEND_URL;
        if (frontendUrl) {
          console.log(`[INFO] SMTP not configured - activation link: ${frontendUrl}/activate/${token}`);
        } else {
          console.warn('[WARN] FRONTEND_URL is not configured; unable to render full activation link.');
          console.log(`[INFO] Activation path: /activate/${token}`);
        }
      }
    }

    // Determine response message based on whether email was sent
    let responseMessage = 'User created successfully';
    if (sendEmail && settings?.smtpEnabled) {
      responseMessage = emailSent 
        ? 'User created successfully. Activation email sent.'
        : 'User created successfully, but activation email failed to send. Token is still valid.';
    }

    res.status(201).json({
      success: true,
      message: responseMessage,
      user: {
        id: user.id,
        email: user.email,
        globalRole: user.globalRole,
      },
    });
  } catch (error) {
    console.error('Create user error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// PATCH /api/system/users/:id - Update user
router.patch('/users/:id', authenticateToken, requireAdminOrSystemAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const currentUser = (req as any).user as { userId: string; globalRole: string; email: string };
    const { email, globalRole, emailVerified, isAccountEnabled, password, sendEmail } = req.body as {
      email?: string;
      globalRole?: string;
      emailVerified?: boolean;
      isAccountEnabled?: boolean;
      password?: string;
      sendEmail?: boolean;
    };

    if (
      isAccountEnabled === false &&
      id === currentUser.userId
    ) {
      return res.status(400).json({
        success: false,
        message: 'You cannot disable your own account',
      });
    }

    // If ADMIN, check if trying to assign SYSTEM_ADMIN role
    if (currentUser.globalRole === 'ADMIN' && globalRole === 'SYSTEM_ADMIN') {
      return res.status(403).json({ 
        success: false, 
        message: 'Administrators cannot assign System Administrator role' 
      });
    }

    // If ADMIN, check if editing user from different domain (only allow same-domain users)
    if (currentUser.globalRole === 'ADMIN') {
      const targetUser = await prisma.user.findUnique({
        where: { id },
        select: { email: true },
      });
      
      if (!targetUser) {
        return res.status(404).json({ success: false, message: 'User not found' });
      }
      
      const currentDomain = currentUser.email.split('@')[1];
      const targetDomain = targetUser.email.split('@')[1];
      
      if (currentDomain !== targetDomain && id !== currentUser.userId) {
        return res.status(403).json({ 
          success: false, 
          message: 'You can only edit users from your own domain' 
        });
      }
    }

    const updateData: Record<string, unknown> = {};

    if (email) updateData.email = email;
    if (globalRole) {
      updateData.globalRole =
        globalRole === 'SYSTEM_ADMIN' ? 'SYSTEM_ADMIN' : globalRole === 'ADMIN' ? 'ADMIN' : 'USER';
    }
    if (emailVerified !== undefined) updateData.emailVerified = emailVerified;
    if (isAccountEnabled !== undefined) updateData.isAccountEnabled = Boolean(isAccountEnabled);

    if (password) {
      updateData.password = await bcrypt.hash(password, 10);
      updateData.emailVerified = true;
    }

    const hasProfileUpdate = Object.keys(updateData).length > 0;

    if (!hasProfileUpdate && !sendEmail) {
      return res.status(400).json({ success: false, message: 'No valid fields to update' });
    }

    const user = hasProfileUpdate
      ? await prisma.user.update({
          where: { id },
          data: updateData,
          select: {
            id: true,
            email: true,
            globalRole: true,
            emailVerified: true,
            isAccountEnabled: true,
          },
        })
      : await prisma.user.findUnique({
          where: { id },
          select: {
            id: true,
            email: true,
            globalRole: true,
            emailVerified: true,
            isAccountEnabled: true,
          },
        });

    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    let responseMessage = 'User updated successfully';

    if (sendEmail) {
      const settings = await prisma.instanceSettings.findUnique({
        where: { id: 'INSTANCE' },
        select: { passwordTokenTTLHours: true, smtpEnabled: true },
      });

      if (!settings?.smtpEnabled) {
        return res.status(400).json({
          success: false,
          message: 'SMTP is not configured. Use "Set password now" instead.',
        });
      }

      const tokenTTLHours = settings.passwordTokenTTLHours || 48;
      const resetToken =
        Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
      const expiresAt = new Date();
      expiresAt.setHours(expiresAt.getHours() + tokenTTLHours);

      await prisma.passwordToken.updateMany({
        where: {
          userId: id,
          purpose: 'PASSWORD_RESET',
          used: false,
        },
        data: {
          used: true,
          usedAt: new Date(),
        },
      });

      await prisma.passwordToken.create({
        data: {
          userId: id,
          token: resetToken,
          purpose: 'PASSWORD_RESET',
          expiresAt,
          used: false,
        },
      });

      const emailSent = await sendPasswordResetEmail(user.email, resetToken, tokenTTLHours);
      responseMessage = emailSent
        ? 'User updated successfully. Password reset email sent.'
        : 'User updated successfully, but password reset email failed to send.';
    }

    res.json({
      success: true,
      message: responseMessage,
      user,
    });
  } catch (error) {
    console.error('Update user error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// DELETE /api/system/users/:id - Delete user
router.delete('/users/:id', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const actorUserId = (req as { user?: { userId: string } }).user?.userId;
    if (!actorUserId) {
      return res.status(401).json({ success: false, message: 'Authentication required' });
    }

    const result = await deleteSystemUser(id, actorUserId);
    if (!result.ok) {
      return res.status(result.status).json({ success: false, message: result.message });
    }

    res.json({
      success: true,
      message: 'User deleted successfully',
    });
  } catch (error) {
    console.error('Delete user error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

export default router;
