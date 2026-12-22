import { isManagedSmtp, managedSmtp } from '../../../platform/email/smtp-env.js';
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
        userSelfRegistrationEnabled: true, customerSelfRegistrationEnabled: true,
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

    if (isManagedSmtp()) {
      const managed = managedSmtp();
      return res.json({ ...settings, smtpManaged: true, smtpEnabled: Boolean(managed),
        smtpHost: null, smtpPort: null, smtpUsername: null, smtpSecure: null,
        fromEmail: managed?.fromEmail ?? null, fromName: managed?.fromName ?? null, replyToEmail: null });
    }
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

    const applicationName = settings?.applicationName?.trim() || 'NoGy';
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
        userSelfRegistrationEnabled: true, customerSelfRegistrationEnabled: true,
        accessRequestExpirationDays: true,
      },
    });

    res.json({
      success: true,
      customerSelfRegistrationEnabled: settings?.customerSelfRegistrationEnabled ?? false,
      userSelfRegistrationEnabled: settings?.userSelfRegistrationEnabled ?? false,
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
    const {accessRequestExpirationDays}=req.body;
    const updateData: Record<string,boolean|number> = {};
    for(const field of ['userSelfRegistrationEnabled','customerSelfRegistrationEnabled']){
      if(req.body[field]===undefined)continue;
      if(typeof req.body[field]!=='boolean')return res.status(400).json({message:'Use a registration switch.'});
      updateData[field]=req.body[field];
    }
    if(updateData.userSelfRegistrationEnabled || updateData.customerSelfRegistrationEnabled){
      const current=await prisma.instanceSettings.findUnique({where:{id:'INSTANCE'},select:{smtpEnabled:true}});
      if(!isSmtpDeliveryActive(current))return res.status(400).json({success:false,message:SELF_REG_REQUIRES_SMTP_MESSAGE});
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

const APPEARANCE_PRESETS = new Set(['LIGHT', 'STANDARD', 'CUSTOM']);
const HEX6 = /^#[0-9A-Fa-f]{6}$/;

function appearanceSelect() {
  return {
    appearancePreset: true,
    appearanceCustomSidebar: true,
    appearanceCustomHeader: true,
    appearanceCustomBackground: true,
    appearanceCustomSidebarFg: true,
    appearanceCustomSelected: true,
    appearanceCustomSelectedFg: true,
    appearanceCustomPrimary: true,
    appearanceCustomPrimaryFg: true,
    appearanceDensity: true,
    updatedAt: true,
  } as const;
}

const APPEARANCE_DENSITIES = new Set(['comfortable', 'compact']);

function appearanceJsonFromSettings(
  settings: {
    appearancePreset: string | null;
    appearanceCustomSidebar: string | null;
    appearanceCustomHeader: string | null;
    appearanceCustomBackground: string | null;
    appearanceCustomSidebarFg: string | null;
    appearanceCustomSelected: string | null;
    appearanceCustomSelectedFg: string | null;
    appearanceCustomPrimary: string | null;
    appearanceCustomPrimaryFg: string | null;
    appearanceDensity: string | null;
    updatedAt: Date;
  } | null,
) {
  return {
    success: true as const,
    appearancePreset: settings?.appearancePreset || 'LIGHT',
    appearanceCustomSidebar: settings?.appearanceCustomSidebar || null,
    appearanceCustomHeader: settings?.appearanceCustomHeader || null,
    appearanceCustomBackground: settings?.appearanceCustomBackground || null,
    appearanceCustomSidebarFg: settings?.appearanceCustomSidebarFg || null,
    appearanceCustomSelected: settings?.appearanceCustomSelected || null,
    appearanceCustomSelectedFg: settings?.appearanceCustomSelectedFg || null,
    appearanceCustomPrimary: settings?.appearanceCustomPrimary || null,
    appearanceCustomPrimaryFg: settings?.appearanceCustomPrimaryFg || null,
    appearanceDensity: settings?.appearanceDensity || null,
    updatedAt: settings?.updatedAt?.toISOString() || null,
  };
}

// GET /api/system/settings/appearance/public — no auth (login/register branding; NGDEV-369-P1)
// Whitelist: appearance fields only (no SMTP / secrets). Mirror logo/public pattern.
router.get('/appearance/public', async (_req, res) => {
  try {
    const settings = await prisma.instanceSettings.findUnique({
      where: { id: 'INSTANCE' },
      select: appearanceSelect(),
    });
    // Short cache to cut FOUC on repeated auth navigations (admin PATCH invalidates via short TTL).
    res.setHeader('Cache-Control', 'public, max-age=30');
    res.json(appearanceJsonFromSettings(settings));
  } catch (error) {
    console.error('Get public appearance error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// GET /api/system/settings/appearance — any authenticated user (Follow-org refresh)
router.get('/appearance', authenticateToken, async (_req, res) => {
  try {
    const settings = await prisma.instanceSettings.findUnique({
      where: { id: 'INSTANCE' },
      select: appearanceSelect(),
    });
    res.json(appearanceJsonFromSettings(settings));
  } catch (error) {
    console.error('Get appearance error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// PATCH /api/system/settings/appearance — System Admin (same class as logo write)
router.patch('/appearance', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const body = req.body as {
      appearancePreset?: unknown;
      appearanceCustomSidebar?: unknown;
      appearanceCustomHeader?: unknown;
      appearanceCustomBackground?: unknown;
      appearanceCustomSidebarFg?: unknown;
      appearanceCustomSelected?: unknown;
      appearanceCustomSelectedFg?: unknown;
      appearanceCustomPrimary?: unknown;
      appearanceCustomPrimaryFg?: unknown;
      appearanceDensity?: unknown;
      expectedUpdatedAt?: unknown;
    };

    const current = await prisma.instanceSettings.findUnique({
      where: { id: 'INSTANCE' },
      select: appearanceSelect(),
    });
    if (!current) {
      return res.status(404).json({ success: false, message: 'Instance settings not found' });
    }

    if (typeof body.expectedUpdatedAt === 'string' && body.expectedUpdatedAt) {
      const expected = new Date(body.expectedUpdatedAt).getTime();
      const actual = current.updatedAt.getTime();
      if (Number.isFinite(expected) && expected !== actual) {
        return res.status(409).json({
          success: false,
          message: 'Appearance was updated by another administrator. Reload and try again.',
          updatedAt: current.updatedAt.toISOString(),
        });
      }
    }

    const updateData: {
      appearancePreset?: string;
      appearanceCustomSidebar?: string | null;
      appearanceCustomHeader?: string | null;
      appearanceCustomBackground?: string | null;
      appearanceCustomSidebarFg?: string | null;
      appearanceCustomSelected?: string | null;
      appearanceCustomSelectedFg?: string | null;
      appearanceCustomPrimary?: string | null;
      appearanceCustomPrimaryFg?: string | null;
      appearanceDensity?: string | null;
    } = {};

    if (typeof body.appearancePreset === 'string') {
      const preset = body.appearancePreset.toUpperCase();
      if (!APPEARANCE_PRESETS.has(preset)) {
        return res.status(400).json({ success: false, message: 'appearancePreset must be LIGHT, STANDARD, or CUSTOM' });
      }
      updateData.appearancePreset = preset;
    }

    const assignHex = (
      key:
        | 'appearanceCustomSidebar'
        | 'appearanceCustomHeader'
        | 'appearanceCustomBackground'
        | 'appearanceCustomSidebarFg'
        | 'appearanceCustomSelected'
        | 'appearanceCustomSelectedFg'
        | 'appearanceCustomPrimary'
        | 'appearanceCustomPrimaryFg',
      value: unknown,
    ) => {
      if (value === null) {
        updateData[key] = null;
        return true;
      }
      if (value === undefined) return true;
      if (typeof value !== 'string' || !HEX6.test(value)) {
        return false;
      }
      updateData[key] = value;
      return true;
    };

    if (!assignHex('appearanceCustomSidebar', body.appearanceCustomSidebar)) {
      return res.status(400).json({ success: false, message: 'appearanceCustomSidebar must be #RRGGBB' });
    }
    if (!assignHex('appearanceCustomHeader', body.appearanceCustomHeader)) {
      return res.status(400).json({ success: false, message: 'appearanceCustomHeader must be #RRGGBB' });
    }
    if (!assignHex('appearanceCustomBackground', body.appearanceCustomBackground)) {
      return res.status(400).json({ success: false, message: 'appearanceCustomBackground must be #RRGGBB' });
    }
    if (!assignHex('appearanceCustomSidebarFg', body.appearanceCustomSidebarFg)) {
      return res.status(400).json({ success: false, message: 'appearanceCustomSidebarFg must be #RRGGBB' });
    }
    if (!assignHex('appearanceCustomSelected', body.appearanceCustomSelected)) {
      return res.status(400).json({ success: false, message: 'appearanceCustomSelected must be #RRGGBB' });
    }
    if (!assignHex('appearanceCustomSelectedFg', body.appearanceCustomSelectedFg)) {
      return res.status(400).json({ success: false, message: 'appearanceCustomSelectedFg must be #RRGGBB' });
    }
    if (!assignHex('appearanceCustomPrimary', body.appearanceCustomPrimary)) {
      return res.status(400).json({ success: false, message: 'appearanceCustomPrimary must be #RRGGBB' });
    }
    if (!assignHex('appearanceCustomPrimaryFg', body.appearanceCustomPrimaryFg)) {
      return res.status(400).json({ success: false, message: 'appearanceCustomPrimaryFg must be #RRGGBB' });
    }

    if (body.appearanceDensity === null) {
      updateData.appearanceDensity = null;
    } else if (typeof body.appearanceDensity === 'string') {
      if (!APPEARANCE_DENSITIES.has(body.appearanceDensity)) {
        return res.status(400).json({ success: false, message: 'appearanceDensity must be comfortable or compact' });
      }
      updateData.appearanceDensity = body.appearanceDensity;
    }

    if (Object.keys(updateData).length === 0) {
      return res.status(400).json({ success: false, message: 'No valid appearance fields to update' });
    }

    const nextPreset = updateData.appearancePreset || current.appearancePreset || 'LIGHT';
    if (nextPreset === 'CUSTOM') {
      const side = updateData.appearanceCustomSidebar ?? current.appearanceCustomSidebar;
      const head = updateData.appearanceCustomHeader ?? current.appearanceCustomHeader;
      const bg = updateData.appearanceCustomBackground ?? current.appearanceCustomBackground;
      if (!side || !head || !bg) {
        return res.status(400).json({
          success: false,
          message: 'CUSTOM requires sidebar, header, and background colours',
        });
      }
    }

    const saved = await prisma.instanceSettings.update({
      where: { id: 'INSTANCE' },
      data: updateData,
      select: appearanceSelect(),
    });

    res.json({
      success: true,
      message: 'Appearance updated',
      appearancePreset: saved.appearancePreset,
      appearanceCustomSidebar: saved.appearanceCustomSidebar,
      appearanceCustomHeader: saved.appearanceCustomHeader,
      appearanceCustomBackground: saved.appearanceCustomBackground,
      appearanceCustomSidebarFg: saved.appearanceCustomSidebarFg,
      appearanceCustomSelected: saved.appearanceCustomSelected,
      appearanceCustomSelectedFg: saved.appearanceCustomSelectedFg,
      appearanceCustomPrimary: saved.appearanceCustomPrimary,
      appearanceCustomPrimaryFg: saved.appearanceCustomPrimaryFg,
      appearanceDensity: saved.appearanceDensity,
      updatedAt: saved.updatedAt.toISOString(),
    });
  } catch (error) {
    console.error('Update appearance error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

export default router;
