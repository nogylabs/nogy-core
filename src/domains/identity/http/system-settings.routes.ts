import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken, requireSystemAdmin, requireAdminReadOnlyOrSystemAdmin } from '../../../platform/auth/auth-middleware.js';
import {
  isSmtpDeliveryActive,
  SELF_REG_REQUIRES_SMTP_MESSAGE,
} from '../registration-smtp-guard.js';

const router = Router();

// GET /api/system/settings - Get instance settings
router.get('/', authenticateToken, requireAdminReadOnlyOrSystemAdmin, async (req, res) => {
  try {
    const settings = await prisma.instanceSettings.findUnique({
      where: { id: 'INSTANCE' },
      select: {
        id: true,
        auditRetentionDays: true,
        passwordTokenTTLHours: true,
        defaultTimezone: true,
        smtpEnabled: true,
        smtpHost: true,
        smtpPort: true,
        smtpUsername: true,
        smtpSecure: true,
        fromEmail: true,
        fromName: true,
        applicationName: true,
        replyToEmail: true,
        logoData: true,
        logoMimeType: true,
        logoFileName: true,
        selfRegistrationEnabled: true,
        allowLoggedInUserDevelopmentWorkspaceCreate: true,
        accessRequestExpirationDays: true,
        allowAccountDeletion: true,
        allowUserArchiving: true,
        allowUserAnonymization: true,
        enableOnboardingWizard: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    res.json(settings || {});
  } catch (error) {
    console.error('Get settings error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// PATCH /api/system/settings - Update general settings (System Admin only)
router.patch('/', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { applicationName, passwordTokenTTLHours, defaultTimezone } = req.body;

    const updateData: any = {};

    if (applicationName !== undefined) {
      const name = String(applicationName).trim();
      if (!name || name.length > 80) {
        return res.status(400).json({ success: false, message: 'Application name must be 1–80 characters' });
      }
      updateData.applicationName = name;
    }
    if (passwordTokenTTLHours !== undefined) updateData.passwordTokenTTLHours = parseInt(passwordTokenTTLHours);
    if (defaultTimezone) updateData.defaultTimezone = defaultTimezone;

    await prisma.instanceSettings.update({
      where: { id: 'INSTANCE' },
      data: updateData,
    });

    res.json({ success: true, message: 'Settings updated' });
  } catch (error) {
    console.error('Update settings error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// GET /api/system/settings/logo - Get current logo (Admin read-only, System Admin full)
router.get('/logo', authenticateToken, requireAdminReadOnlyOrSystemAdmin, async (req, res) => {
  try {
    const settings = await prisma.instanceSettings.findUnique({
      where: { id: 'INSTANCE' },
      select: {
        logoData: true,
        logoMimeType: true,
        logoFileName: true,
      },
    });

    if (!settings || !settings.logoData) {
      return res.json({ success: true, logo: null });
    }

    res.json({
      success: true,
      logo: {
        data: settings.logoData,
        mimeType: settings.logoMimeType,
        fileName: settings.logoFileName,
      },
    });
  } catch (error) {
    console.error('Get logo error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// POST /api/system/settings/logo - Upload/update logo (System Admin only)
router.post('/logo', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { logoData, mimeType, fileName } = req.body;

    if (!logoData || !mimeType) {
      return res.status(400).json({ success: false, message: 'Logo data and MIME type are required' });
    }

    // Validate MIME type
    const validMimeTypes = ['image/png', 'image/jpeg', 'image/jpg', 'image/svg+xml'];
    if (!validMimeTypes.includes(mimeType)) {
      return res.status(400).json({ success: false, message: 'Invalid image format. Supported: PNG, JPG, SVG' });
    }

    // Validate base64 format (basic check)
    if (!logoData.startsWith('data:') && !logoData.match(/^[A-Za-z0-9+/=]+$/)) {
      return res.status(400).json({ success: false, message: 'Invalid logo data format' });
    }

    await prisma.instanceSettings.update({
      where: { id: 'INSTANCE' },
      data: {
        logoData,
        logoMimeType: mimeType,
        logoFileName: fileName || null,
      },
    });

    res.json({ success: true, message: 'Logo updated successfully' });
  } catch (error) {
    console.error('Update logo error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// DELETE /api/system/settings/logo - Remove logo
router.delete('/logo', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    await prisma.instanceSettings.update({
      where: { id: 'INSTANCE' },
      data: {
        logoData: null,
        logoMimeType: null,
        logoFileName: null,
      },
    });

    res.json({ success: true, message: 'Logo removed successfully' });
  } catch (error) {
    console.error('Delete logo error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// Public endpoint to get logo (no auth required for login page)
router.get('/logo/public', async (req, res) => {
  try {
    const settings = await prisma.instanceSettings.findUnique({
      where: { id: 'INSTANCE' },
      select: {
        logoData: true,
        logoMimeType: true,
        logoFileName: true,
        applicationName: true,
      },
    });

    const applicationName = settings?.applicationName?.trim() || 'NoGira';
    if (!settings || !settings.logoData) {
      return res.json({ success: true, logo: null, applicationName });
    }

    res.json({
      success: true,
      applicationName,
      logo: {
        data: settings.logoData,
        mimeType: settings.logoMimeType,
        fileName: settings.logoFileName,
      },
    });
  } catch (error) {
    console.error('Get public logo error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// Get registration settings (public endpoint for checking registration status)
router.get('/registration', async (req, res) => {
  try {
    const settings = await prisma.instanceSettings.findUnique({
      where: { id: 'INSTANCE' },
      select: {
        selfRegistrationEnabled: true,
        accessRequestExpirationDays: true,
      },
    });

    res.json({
      success: true,
      selfRegistrationEnabled: settings?.selfRegistrationEnabled ?? false,
      accessRequestExpirationDays: settings?.accessRequestExpirationDays ?? 30,
    });
  } catch (error) {
    console.error('Get registration settings error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// PATCH /api/system/settings/general — lifecycle + onboarding wizard toggles (NG-712)
router.patch('/general', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const body = req.body as {
      allowAccountDeletion?: unknown;
      allowUserArchiving?: unknown;
      allowUserAnonymization?: unknown;
      enableOnboardingWizard?: unknown;
    };

    const updateData: {
      allowAccountDeletion?: boolean;
      allowUserArchiving?: boolean;
      allowUserAnonymization?: boolean;
      enableOnboardingWizard?: boolean;
    } = {};

    if (typeof body.allowAccountDeletion === 'boolean') {
      updateData.allowAccountDeletion = body.allowAccountDeletion;
    }
    if (typeof body.allowUserArchiving === 'boolean') {
      updateData.allowUserArchiving = body.allowUserArchiving;
    }
    if (typeof body.allowUserAnonymization === 'boolean') {
      updateData.allowUserAnonymization = body.allowUserAnonymization;
    }
    if (typeof body.enableOnboardingWizard === 'boolean') {
      updateData.enableOnboardingWizard = body.enableOnboardingWizard;
    }

    if (Object.keys(updateData).length === 0) {
      return res.status(400).json({ success: false, message: 'No valid fields to update' });
    }

    await prisma.instanceSettings.update({
      where: { id: 'INSTANCE' },
      data: updateData,
    });

    res.json({ success: true, message: 'General settings updated' });
  } catch (error) {
    console.error('Update general settings error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// Update registration settings (System Admin only)
router.patch('/registration', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { selfRegistrationEnabled, accessRequestExpirationDays } = req.body;

    const updateData: any = {};
    
    if (typeof selfRegistrationEnabled === 'boolean') {
      if (selfRegistrationEnabled) {
        const current = await prisma.instanceSettings.findUnique({
          where: { id: 'INSTANCE' },
          select: { smtpEnabled: true },
        });
        if (!isSmtpDeliveryActive(current)) {
          return res.status(400).json({ success: false, message: SELF_REG_REQUIRES_SMTP_MESSAGE });
        }
      }
      updateData.selfRegistrationEnabled = selfRegistrationEnabled;
    }
    
    if (accessRequestExpirationDays !== undefined) {
      const days = parseInt(accessRequestExpirationDays);
      if (days < 1 || days > 365) {
        return res.status(400).json({ success: false, message: 'Expiration days must be between 1 and 365' });
      }
      updateData.accessRequestExpirationDays = days;
    }

    await prisma.instanceSettings.update({
      where: { id: 'INSTANCE' },
      data: updateData,
    });

    res.json({ success: true, message: 'Registration settings updated' });
  } catch (error) {
    console.error('Update registration settings error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// GET workspace-creation settings (authenticated — used by System Settings)
router.get('/workspace-creation', authenticateToken, requireAdminReadOnlyOrSystemAdmin, async (_req, res) => {
  try {
    const settings = await prisma.instanceSettings.findUnique({
      where: { id: 'INSTANCE' },
      select: { allowLoggedInUserDevelopmentWorkspaceCreate: true },
    });

    res.json({
      success: true,
      allowLoggedInUserDevelopmentWorkspaceCreate:
        settings?.allowLoggedInUserDevelopmentWorkspaceCreate ?? true,
    });
  } catch (error) {
    console.error('Get workspace creation settings error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// PATCH workspace-creation settings (System Admin only — NGB-046)
router.patch('/workspace-creation', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { allowLoggedInUserDevelopmentWorkspaceCreate } = req.body as {
      allowLoggedInUserDevelopmentWorkspaceCreate?: unknown;
    };

    if (typeof allowLoggedInUserDevelopmentWorkspaceCreate !== 'boolean') {
      return res.status(400).json({
        success: false,
        message: 'allowLoggedInUserDevelopmentWorkspaceCreate boolean required',
      });
    }

    await prisma.instanceSettings.update({
      where: { id: 'INSTANCE' },
      data: { allowLoggedInUserDevelopmentWorkspaceCreate },
    });

    res.json({ success: true, message: 'Workspace creation settings updated' });
  } catch (error) {
    console.error('Update workspace creation settings error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

export default router;
