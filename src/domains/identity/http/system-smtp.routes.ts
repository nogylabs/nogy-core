import { isManagedSmtp } from '../../../platform/email/smtp-env.js';
import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken, requireSystemAdmin } from '../../../platform/auth/auth-middleware.js';
import { disableSelfRegistration } from '../registration-smtp-guard.js';

const router = Router();

router.use((_req, res, next) => {
  if (isManagedSmtp()) return res.status(403).json({ success: false, message: 'Email delivery is managed by your host.' });
  next();
});

/** PATCH /api/system/settings/smtp/enabled — flip `smtpEnabled` without wiping host/credentials (NG-097). */
router.patch('/enabled', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { smtpEnabled } = req.body as { smtpEnabled?: unknown };
    if (typeof smtpEnabled !== 'boolean') {
      return res.status(400).json({ success: false, message: 'smtpEnabled boolean required' });
    }
    await prisma.instanceSettings.update({
      where: { id: 'INSTANCE' },
      data: { smtpEnabled },
    });
    if (!smtpEnabled) {
      await disableSelfRegistration();
    }
    res.json({ success: true, smtpEnabled });
  } catch (error) {
    console.error('SMTP enabled toggle error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// PATCH /api/system/settings/smtp - Update SMTP configuration (System Admin only)
router.patch('/', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { smtpHost, smtpPort, smtpUsername, smtpPassword, smtpSecure, fromEmail, fromName, replyToEmail } = req.body;

    if (!smtpHost || !smtpPort || !smtpUsername || !fromEmail) {
      return res.status(400).json({ success: false, message: 'Host, Port, Username, and From Email are required' });
    }

    // Update SMTP settings
    const updateData: any = {
      smtpEnabled: true,
      smtpHost,
      smtpPort: parseInt(smtpPort),
      smtpUsername,
      smtpSecure: smtpSecure || false,
      fromEmail,
      fromName: fromName || null,
      replyToEmail: replyToEmail || null,
      smtpUpdatedAt: new Date(),
    };

    // Only update password if provided
    if (smtpPassword) {
      updateData.smtpPassword = smtpPassword; // TODO: Encrypt before storing
    }

    await prisma.instanceSettings.update({
      where: { id: 'INSTANCE' },
      data: updateData,
    });

    res.json({ success: true, message: 'SMTP configuration saved' });
  } catch (error) {
    console.error('Update SMTP error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// POST /api/system/settings/smtp/test - Test SMTP connection (System Admin only)
router.post('/test', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { smtpHost, smtpPort, smtpUsername, smtpPassword, smtpSecure, testEmail, fromEmail, fromName } = req.body;

    if (!smtpHost || !smtpPort || !smtpUsername || !smtpPassword) {
      return res.status(400).json({ success: false, message: 'All SMTP fields required for testing' });
    }

    if (!testEmail || !testEmail.includes('@')) {
      return res.status(400).json({ success: false, message: 'Valid test email address is required' });
    }

    if (!fromEmail) {
      return res.status(400).json({ success: false, message: 'From email is required for testing' });
    }

    // Import the test email function
    const { sendTestEmail } = await import('../../../platform/email/email.service.js');
    
    // Send actual test email
    const result = await sendTestEmail(testEmail, {
      host: smtpHost,
      port: parseInt(smtpPort),
      username: smtpUsername,
      password: smtpPassword,
      secure: smtpSecure || false,
      fromEmail,
      fromName: fromName || undefined,
    });

    if (!result.success) {
      return res.status(400).json({ success: false, message: result.message });
    }
    
    res.json({ success: true, message: result.message });
  } catch (error) {
    console.error('SMTP test error:', error);
    res.status(500).json({ success: false, message: 'SMTP connection test failed' });
  }
});

// DELETE /api/system/settings/smtp - Delete SMTP configuration
router.delete('/', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    await prisma.instanceSettings.update({
      where: { id: 'INSTANCE' },
      data: {
        smtpEnabled: false,
        smtpHost: null,
        smtpPort: null,
        smtpUsername: null,
        smtpPassword: null,
        smtpSecure: null,
        fromEmail: null,
        fromName: null,
        replyToEmail: null,
        smtpUpdatedAt: null,
        smtpUpdatedByUserId: null,
        userSelfRegistrationEnabled: false, customerSelfRegistrationEnabled: false,
      },
    });

    res.json({ success: true, message: 'SMTP configuration deleted' });
  } catch (error) {
    console.error('Delete SMTP error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

export default router;
