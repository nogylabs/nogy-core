import { smtpDeliveryEnabled } from '../../../platform/email/smtp-env.js';
import { Router } from 'express';
import bcrypt from 'bcrypt';
import prisma from '../../../platform/persistence/prisma.js';
import { loadAvatarMetaByUserIds, toUserLiteDto } from '../user-avatar-enrichment.service.js';
import { sendActivationEmail, sendPasswordResetEmail } from '../../../platform/email/email.service.js';
import { deleteSystemUser } from '../core/system-user-delete.service.js';
import { archiveUser } from '../services/archive-user.service.js';
import { restoreUser } from '../services/restore-user.service.js';
import { anonymizeUser } from '../services/anonymize-user.service.js';
import { UserLifecycleError } from '../services/user-lifecycle.errors.js';
import { findUserByEmail } from '../user-email-lookup.js';
import { authenticateToken, requireSystemAdmin, requireAdminOrSystemAdmin } from '../../../platform/auth/auth-middleware.js';
import {
  adminCreatableRoles,
  adminUserAllowedActions,
  canAdminManageUser,
  type AdminUserChange,
} from '../../access-control/policies/index.js';

/** NGDEV-461-P8 — number of ACTIVE SYSTEM_ADMIN accounts (drives the last-admin guard in the UI flags). */
async function countActiveSystemAdmins(): Promise<number> {
  return prisma.user.count({ where: { globalRole: 'SYSTEM_ADMIN', lifecycleStatus: 'ACTIVE' } });
}

function isLastActiveSystemAdmin(
  target: { globalRole: string; lifecycleStatus: string },
  activeSystemAdmins: number,
): boolean {
  return target.globalRole === 'SYSTEM_ADMIN' && target.lifecycleStatus === 'ACTIVE' && activeSystemAdmins <= 1;
}

/** NGDEV-469 — returns a 403/404 response body when the actor may not make this change, else null. */
async function adminUserChangeDenied(
  actor: { userId: string; globalRole: string },
  targetId: string,
  change: AdminUserChange | ((target: { email: string | null; globalRole: string; lifecycleStatus: string }) => AdminUserChange),
): Promise<{ status: 403 | 404; message: string } | null> {
  if (actor.globalRole === 'SYSTEM_ADMIN') return null;
  const target = await prisma.user.findUnique({
    where: { id: targetId },
    select: { email: true, globalRole: true, lifecycleStatus: true },
  });
  if (!target) return { status: 404, message: 'User not found' };
  if (typeof change === 'function') change = change(target);
  const decision = canAdminManageUser({
    actorRole: actor.globalRole,
    targetRole: target.globalRole,
    isSelf: targetId === actor.userId,
    change,
  });
  return decision.ok ? null : { status: 403, message: decision.message };
}

/** Route guard factory for archive / restore ({ lifecycle }) and anonymize ({ anonymize }). */
function requireAdminMay(change: AdminUserChange) {
  return async (req: any, res: any, next: any) => {
    try {
      const denied = await adminUserChangeDenied(req.user, req.params.id, change);
      if (denied) return res.status(denied.status).json({ success: false, message: denied.message });
      next();
    } catch (e) {
      console.error('requireAdminMay error:', e);
      return res.status(500).json({ success: false, message: 'Authorization failed' });
    }
  };
}
const requireAdminMayChangeLifecycle = requireAdminMay({ lifecycle: true });
const requireAdminMayAnonymize = requireAdminMay({ anonymize: true });
import settingsRoutes from './system-settings.routes.js';
import workingCalendarRoutes from './system-working-calendar.routes.js';
import smtpRoutes from './system-smtp.routes.js';
import systemNotificationRoutes from '../../notifications/http/system-notification.routes.js';
import systemNotificationJobsRoutes from '../../notifications/http/system-notification-jobs.routes.js';
import systemNotificationPolicyRoutes from '../../notifications/http/system-notification-policy.routes.js';
import systemWorkspaceNotificationDefaultsRoutes from '../../notifications/http/system-workspace-notification-defaults.routes.js';
import systemPrioritySchemeRoutes from '../../priorities/http/system-priority-scheme.routes.js';
import systemWorkerHealthRoutes from '../../notifications/http/system-worker-health.routes.js';

const router = Router();

function sendLifecycleError(res: import('express').Response, err: unknown) {
  if (err instanceof UserLifecycleError) {
    return res.status(err.statusCode).json({ success: false, message: err.message, code: err.code });
  }
  throw err;
}

// Mount settings sub-routers (smtp + working-calendar before generic /settings)
router.use('/settings/smtp', smtpRoutes);
router.use('/settings/working-calendar', workingCalendarRoutes);
router.use('/settings', settingsRoutes);
router.use('/notifications', systemNotificationRoutes);
router.use('/notifications', systemNotificationJobsRoutes);
router.use('/notification-policy', systemNotificationPolicyRoutes);
router.use('/workspace-notification-defaults', systemWorkspaceNotificationDefaultsRoutes);
router.use('/priority-scheme', systemPrioritySchemeRoutes);
router.use('/worker-health', systemWorkerHealthRoutes);

// Users - List users (SYSTEM_ADMIN and ADMIN see every account)
// GET /api/system/users - List users
router.get('/users', authenticateToken, requireAdminOrSystemAdmin, async (req, res) => {
  try {
    const current = (req as any).user as { userId: string; email: string; globalRole: string };

    const select = {
      id: true,
      email: true,
      emailVerified: true,
      globalRole: true,
      createdAt: true,
      updatedAt: true,
      fullName: true,
      isAccountEnabled: true,
      lifecycleStatus: true,
      origin: true,
      archivedAt: true,
      anonymizedAt: true,
    } as const;

    const lifecycleParam = String(req.query.lifecycle ?? 'all').toLowerCase();
    const lifecycleWhere =
      lifecycleParam === 'active'
        ? { lifecycleStatus: 'ACTIVE' as const }
        : lifecycleParam === 'archived'
          ? { lifecycleStatus: 'ARCHIVED' as const }
          : {};

    // NGDEV-461-P8: ADMIN and SYSTEM_ADMIN both see every account; what they may change is in allowedActions.
    const users = await prisma.user.findMany({
      where: lifecycleWhere,
      select,
      orderBy: { createdAt: 'desc' },
    });
    const activeSystemAdmins = await countActiveSystemAdmins();

    const avatarByUserId = await loadAvatarMetaByUserIds(users.map((u) => u.id));
    const enriched = users.map((u) => {
      const lite = toUserLiteDto(
        { id: u.id, email: u.email, fullName: u.fullName, lifecycleStatus: u.lifecycleStatus },
        avatarByUserId,
      );
      return {
        ...u,
        email: lite.email,
        fullName: lite.fullName,
        isAccountEnabled: u.lifecycleStatus === 'ACTIVE',
        avatarFileId: lite.avatarFileId,
        avatarVersion: lite.avatarVersion,
        avatarUrl: lite.avatarUrl,
        allowedActions: adminUserAllowedActions({
          actorRole: current.globalRole,
          targetRole: u.globalRole,
          isSelf: u.id === current.userId,
          targetLifecycle: u.lifecycleStatus,
          targetOrigin: u.origin,
          isLastActiveSystemAdmin: isLastActiveSystemAdmin(u, activeSystemAdmins),
        }),
      };
    });

    res.json({
      users: enriched,
      viewer: {
        globalRole: current.globalRole,
        canCreateUsers: adminCreatableRoles(current.globalRole).length > 0,
        creatableRoles: adminCreatableRoles(current.globalRole),
      },
    });
  } catch (error) {
    console.error('Get users error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// GET /api/system/users/:id/account — NG-736 / NGB-076 readonly public profile for admins
router.get('/users/:id/account', authenticateToken, requireAdminOrSystemAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const current = (req as any).user as { userId: string; email: string; globalRole: string };

    const user = await prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        email: true,
        fullName: true,
        timezone: true,
        emailVerified: true,
        globalRole: true,
        lifecycleStatus: true,
        origin: true,
        createdAt: true,
        updatedAt: true,
        directoryAccounts: {
          take: 1,
          select: { directory: { select: { type: true } } },
        },
        memberships: {
          orderBy: { createdAt: 'asc' },
          select: {
            role: true,
            createdAt: true,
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
        },
      },
    });

    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    const avatarBy = await loadAvatarMetaByUserIds([user.id]);
    const lite = toUserLiteDto(
      {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        lifecycleStatus: user.lifecycleStatus,
      },
      avatarBy,
    );

    const directoryType = user.directoryAccounts[0]?.directory?.type || 'INTERNAL';

    function ownerLabel(owner: { email: string | null; fullName: string | null }): string {
      const n = owner.fullName?.trim();
      return n || owner.email || 'User';
    }

    function roleLabel(ws: { ownerUserId: string }, membershipRole: string, memberUserId: string): string {
      if (ws.ownerUserId === memberUserId) return 'Owner';
      if (membershipRole === 'MANAGER') return 'Manager';
      if (membershipRole === 'GUEST') return 'Guest';
      return 'Member';
    }

    return res.json({
      id: user.id,
      email: lite.email,
      fullName: lite.fullName,
      timezone: user.timezone,
      emailVerified: user.emailVerified,
      globalRole: user.globalRole,
      isAccountEnabled: user.lifecycleStatus === 'ACTIVE',
      lifecycleStatus: user.lifecycleStatus,
      origin: user.origin,
      directoryType,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
      avatarFileId: lite.avatarFileId,
      avatarUrl: lite.avatarUrl,
      canDeleteAccount: false,
      allowedActions: adminUserAllowedActions({
        actorRole: current.globalRole,
        targetRole: user.globalRole,
        isSelf: user.id === current.userId,
        targetLifecycle: user.lifecycleStatus,
        targetOrigin: user.origin,
        isLastActiveSystemAdmin: isLastActiveSystemAdmin(user, await countActiveSystemAdmins()),
      }),
      workspaces: user.memberships.map((m) => ({
        workspaceId: m.workspace.id,
        key: m.workspace.slug,
        name: m.workspace.name,
        ownerLabel: ownerLabel(m.workspace.owner),
        roleLabel: roleLabel(m.workspace, m.role, user.id),
        joinedAt: m.createdAt.toISOString(),
      })),
    });
  } catch (error) {
    console.error('Get user account error:', error);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// GET /api/system/users/:id/usage - Usage counts for delete warnings
router.get('/users/:id/usage', authenticateToken, requireAdminOrSystemAdmin, async (req, res) => {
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
router.post('/users', authenticateToken, requireAdminOrSystemAdmin, async (req, res) => {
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

    // NGDEV-461-P8: ADMIN may create USER / ADMIN accounts, never SYSTEM_ADMIN.
    const actor = (req as any).user as { globalRole: string };
    const requestedRole = globalRole === 'CUSTOMER' ? 'CUSTOMER' : globalRole === 'SYSTEM_ADMIN' ? 'SYSTEM_ADMIN' : globalRole === 'ADMIN' ? 'ADMIN' : 'USER';
    if (!adminCreatableRoles(actor.globalRole).includes(requestedRole)) {
      return res.status(403).json({ success: false, message: 'Administrators cannot assign System Administrator role' });
    }

    // Check if user already exists
    const existing = await findUserByEmail(email);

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
        globalRole: (globalRole === 'CUSTOMER' ? 'CUSTOMER' : globalRole === 'SYSTEM_ADMIN' ? 'SYSTEM_ADMIN' : globalRole === 'ADMIN' ? 'ADMIN' : 'USER') as any,
        origin: 'ADMIN_CREATED',
        lifecycleStatus: 'ACTIVE',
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
      if (sendEmail && smtpDeliveryEnabled(settings?.smtpEnabled)) {
        console.log(`[INFO] Activation token generated for ${email}: ${token} (expires in ${tokenTTLHours}h)`);
        console.log(`[EMAIL] Sending activation email to ${email}...`);
        
        emailSent = await sendActivationEmail(email, token, tokenTTLHours);
        
        if (emailSent) {
          console.log(`[EMAIL] Activation email sent successfully to ${email}`);
        } else {
          console.warn(`[EMAIL] Failed to send activation email to ${email} - token is still valid for ${tokenTTLHours}h`);
        }
      } else if (sendEmail && !smtpDeliveryEnabled(settings?.smtpEnabled)) {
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
    if (sendEmail && smtpDeliveryEnabled(settings?.smtpEnabled)) {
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
    const { email, fullName, globalRole, emailVerified, isAccountEnabled, password, sendEmail, origin } =
      req.body as {
      email?: string;
      fullName?: string;
      globalRole?: string;
      emailVerified?: boolean;
      isAccountEnabled?: boolean;
      password?: string;
      sendEmail?: boolean;
      origin?: string;
    };

    const VALID_ORIGINS = new Set([
      'SELF_REGISTERED',
      'INVITED',
      'ADMIN_CREATED',
      'IMPORTED',
      'SYSTEM',
    ]);

    if (origin !== undefined) {
      if (currentUser.globalRole !== 'SYSTEM_ADMIN') {
        return res.status(403).json({
          success: false,
          message: 'Only system administrators can change account source',
          code: 'ORIGIN_UPDATE_FORBIDDEN',
        });
      }
      if (!VALID_ORIGINS.has(origin)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid account source',
          code: 'INVALID_ORIGIN',
        });
      }
    }

    // NGDEV-469 / NGDEV-461-P8: ADMIN may only archive/restore a SYSTEM_ADMIN, and may not change their own
    // email/role/password/status through this admin route.
    const denied = await adminUserChangeDenied(currentUser, id, (target) => ({
      profile: fullName !== undefined || emailVerified !== undefined || origin !== undefined,
      email: email !== undefined && email.trim().toLowerCase() !== (target.email ?? '').toLowerCase(),
      password: Boolean(password) || Boolean(sendEmail),
      globalRole: globalRole !== undefined && globalRole !== target.globalRole,
      lifecycle: isAccountEnabled !== undefined && isAccountEnabled !== (target.lifecycleStatus === 'ACTIVE'),
    }));
    if (denied) {
      return res.status(denied.status).json({ success: false, message: denied.message });
    }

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

    const updateData: Record<string, unknown> = {};

    if (email) updateData.email = email;
    if (fullName !== undefined) {
      const trimmed = typeof fullName === 'string' ? fullName.trim() : '';
      updateData.fullName = trimmed.length > 0 ? trimmed : null;
    }
    if (globalRole) {
      updateData.globalRole =
        globalRole === 'CUSTOMER' ? 'CUSTOMER' : globalRole === 'SYSTEM_ADMIN' ? 'SYSTEM_ADMIN' : globalRole === 'ADMIN' ? 'ADMIN' : 'USER';
    }
    if (emailVerified !== undefined) updateData.emailVerified = emailVerified;
    if (origin !== undefined) updateData.origin = origin;
    const hasLifecycleToggle = isAccountEnabled !== undefined;
    if (hasLifecycleToggle) {
      const enabled = Boolean(isAccountEnabled);
      if (enabled) {
        await restoreUser({ userId: id });
      } else {
        await archiveUser({ userId: id, actorUserId: currentUser.userId });
      }
    }

    if (password) {
      updateData.password = await bcrypt.hash(password, 10);
      updateData.emailVerified = true;
    }

    const hasProfileUpdate = Object.keys(updateData).length > 0;

    if (!hasProfileUpdate && !sendEmail && !hasLifecycleToggle) {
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
            lifecycleStatus: true,
            origin: true,
            archivedAt: true,
            anonymizedAt: true,
          },
        })
      : await prisma.user.findUnique({
          where: { id },
          select: {
            id: true,
            email: true,
            globalRole: true,
            emailVerified: true,
            lifecycleStatus: true,
            origin: true,
            archivedAt: true,
            anonymizedAt: true,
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

      if (!smtpDeliveryEnabled(settings?.smtpEnabled)) {
        return res.status(400).json({
          success: false,
          message: 'SMTP is not configured. Use "Set password now" instead.',
        });
      }

      const tokenTTLHours = settings?.passwordTokenTTLHours || 48;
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

      if (!user.email) {
        return res.status(400).json({ success: false, message: 'User has no email address on file' });
      }
      const emailSent = await sendPasswordResetEmail(user.email, resetToken, tokenTTLHours);
      responseMessage = emailSent
        ? 'User updated successfully. Password reset email sent.'
        : 'User updated successfully, but password reset email failed to send.';
    }

    res.json({
      success: true,
      message: responseMessage,
      user: { ...user, isAccountEnabled: user.lifecycleStatus === 'ACTIVE' },
    });
  } catch (error) {
    try {
      return sendLifecycleError(res, error);
    } catch {
      console.error('Update user error:', error);
      res.status(500).json({ success: false, message: 'Internal server error' });
    }
  }
});

async function loadInstanceLifecyclePolicy() {
  return prisma.instanceSettings.findUnique({
    where: { id: 'INSTANCE' },
    select: { allowUserArchiving: true, allowUserAnonymization: true },
  });
}

// POST /api/system/users/:id/archive — NG-708
router.post('/users/:id/archive', authenticateToken, requireAdminOrSystemAdmin, requireAdminMayChangeLifecycle, async (req, res) => {
  try {
    const policy = await loadInstanceLifecyclePolicy();
    if (!policy?.allowUserArchiving) {
      return res.status(403).json({
        success: false,
        message: 'User archiving is disabled for this instance',
        code: 'USER_ARCHIVING_DISABLED',
      });
    }

    const { id } = req.params;
    const actorUserId = (req as { user?: { userId: string } }).user?.userId;
    if (!actorUserId) {
      return res.status(401).json({ success: false, message: 'Authentication required' });
    }
    if (id === actorUserId) {
      return res.status(400).json({ success: false, message: 'You cannot archive your own account', code: 'SELF_LIFECYCLE_FORBIDDEN' });
    }
    await archiveUser({ userId: id, actorUserId });
    const user = await prisma.user.findUnique({
      where: { id },
      select: { id: true, email: true, globalRole: true, emailVerified: true, lifecycleStatus: true, origin: true },
    });
    return res.json({ success: true, message: 'User archived', user: { ...user, isAccountEnabled: false } });
  } catch (error) {
    try {
      return sendLifecycleError(res, error);
    } catch {
      console.error('Archive user error:', error);
      return res.status(500).json({ success: false, message: 'Internal server error' });
    }
  }
});

// POST /api/system/users/:id/restore — NG-708
router.post('/users/:id/restore', authenticateToken, requireAdminOrSystemAdmin, requireAdminMayChangeLifecycle, async (req, res) => {
  try {
    const { id } = req.params;
    const actorUserId = (req as { user?: { userId: string } }).user?.userId;
    if (!actorUserId) {
      return res.status(401).json({ success: false, message: 'Authentication required' });
    }
    if (id === actorUserId) {
      return res.status(400).json({ success: false, message: 'You cannot restore your own account via this action', code: 'SELF_LIFECYCLE_FORBIDDEN' });
    }
    await restoreUser({ userId: id });
    const user = await prisma.user.findUnique({
      where: { id },
      select: { id: true, email: true, globalRole: true, emailVerified: true, lifecycleStatus: true, origin: true },
    });
    return res.json({ success: true, message: 'User restored', user: { ...user, isAccountEnabled: true } });
  } catch (error) {
    try {
      return sendLifecycleError(res, error);
    } catch {
      console.error('Restore user error:', error);
      return res.status(500).json({ success: false, message: 'Internal server error' });
    }
  }
});

// POST /api/system/users/:id/anonymize — NG-708
router.post('/users/:id/anonymize', authenticateToken, requireAdminOrSystemAdmin, requireAdminMayAnonymize, async (req, res) => {
  try {
    const policy = await loadInstanceLifecyclePolicy();
    if (!policy?.allowUserAnonymization) {
      return res.status(403).json({
        success: false,
        message: 'User anonymization is disabled for this instance',
        code: 'USER_ANONYMIZATION_DISABLED',
      });
    }

    const { id } = req.params;
    const actorUserId = (req as { user?: { userId: string } }).user?.userId;
    if (!actorUserId) {
      return res.status(401).json({ success: false, message: 'Authentication required' });
    }
    if (id === actorUserId) {
      return res.status(400).json({ success: false, message: 'You cannot anonymize your own account', code: 'SELF_LIFECYCLE_FORBIDDEN' });
    }
    await anonymizeUser({ userId: id, actorUserId });
    const user = await prisma.user.findUnique({
      where: { id },
      select: { id: true, email: true, fullName: true, globalRole: true, lifecycleStatus: true, origin: true },
    });
    return res.json({ success: true, message: 'User anonymized', user: { ...user, isAccountEnabled: false } });
  } catch (error) {
    try {
      return sendLifecycleError(res, error);
    } catch {
      console.error('Anonymize user error:', error);
      return res.status(500).json({ success: false, message: 'Internal server error' });
    }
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
