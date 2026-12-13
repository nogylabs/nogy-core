import { Router } from 'express';
import { randomUUID } from 'crypto';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { submitForm, FormSubmitError } from '../services/form-submit.service.js';
import { findValidPreview } from '../services/form-preview.service.js';
import { isPubliclySubmittable } from '../services/form-publish.service.js';
import { recordFormAttempt, FormRateLimitError } from '../services/form-rate-limit.service.js';
import { formLogoIds, readFormLogo } from '../services/form-logo.service.js';
import { DEFAULT_UNAVAILABLE } from '../services/form-message-defaults.js';

const router = Router();

function optionalAuth(req: any, res: any, next: any) {
  const header = req.headers?.authorization;
  if (!header) return next();
  return authenticateToken(req, res, next);
}

router.get('/:code', optionalAuth, async (req: any, res) => {
  const form = await prisma.activityForm.findUnique({
    where: { code: String(req.params.code).toUpperCase() },
    include: {
      fields: {
        orderBy: { position: 'asc' },
        include: {
          field: { select: { id: true, key: true, type: true, name: true } },
          options: { orderBy: { position: 'asc' }, include: { option: { select: { id: true, label: true, color: true } } } },
        },
      },
    },
  });
  if (!form) return res.status(404).json({ error: 'Form not found' });

  const preview = await findValidPreview(form.id, typeof req.query.preview === 'string' ? req.query.preview : undefined);
  const open = isPubliclySubmittable(form.status, Boolean(preview));
  if (!open) {
    return res.status(form.status === 'DISABLED' || form.status === 'DRAFT' ? 200 : 404).json({
      code: form.code,
      unavailable: true,
      message: form.unavailableMessage || DEFAULT_UNAVAILABLE,
    });
  }
  if (form.access === 'INTERNAL' && !req.user) {
    return res.json({ code: form.code, access: form.access, requiresAuth: true, name: form.name });
  }

  const logos = await formLogoIds([form.id]);
  return res.json({
    code: form.code,
    name: form.name,
    description: form.description,
    bannerColor: form.bannerColor,
    hasLogo: logos.has(form.id),
    access: form.access,
    status: form.status,
    configVersion: form.configVersion,
    requiresAuth: false,
    privacyRequired: false,
    allowRegistration: form.access === 'PUBLIC' && form.allowRegistration,
    thirdPartySharing:
      form.access === 'PUBLIC' &&
      form.thirdPartySharingEnabled &&
      Boolean(form.thirdPartySharingParties?.trim()) &&
      Boolean(form.thirdPartySharingPurpose?.trim())
        ? {
            parties: form.thirdPartySharingParties!.trim(),
            purpose: form.thirdPartySharingPurpose!.trim(),
          }
        : null,
    successMessage: form.successMessage,
    errorMessage: form.errorMessage,
    viewerEmail: req.user?.email ?? null,
    fields: form.fields.map((row) => ({
      fieldId: row.fieldId,
      key: row.field.key,
      type: row.field.type,
      label: row.label || row.field.name,
      helpText: row.helpText,
      required: row.required || row.field.key === 'SUMMARY',
      defaultValue: row.defaultValue,
      options: row.options.map((option) => ({
        id: option.option.id,
        label: option.option.label,
        color: option.option.color,
      })),
    })),
  });
});

router.get('/:code/logo', optionalAuth, async (req: any, res) => {
  const form = await prisma.activityForm.findUnique({ where: { code: String(req.params.code).toUpperCase() } });
  if (!form) return res.status(404).end();
  const preview = await findValidPreview(form.id, typeof req.query.preview === 'string' ? req.query.preview : undefined);
  if (!isPubliclySubmittable(form.status, Boolean(preview))) return res.status(404).end();
  if (form.access === 'INTERNAL' && !req.user) return res.status(401).end();
  const file = await readFormLogo(form.id);
  if (!file) return res.status(404).end();
  res.setHeader('Content-Type', file.mimeType);
  res.setHeader('Cache-Control', 'private, max-age=300');
  return res.send(file.buffer);
});

router.post('/:code/submissions', optionalAuth, async (req: any, res) => {
  const code = String(req.params.code).toUpperCase();
  try {
    recordFormAttempt(String(req.ip || req.socket?.remoteAddress || 'unknown'), code);
    const result = await submitForm({
      code,
      configVersion: Number(req.body?.configVersion),
      previewToken: typeof req.body?.previewToken === 'string' ? req.body.previewToken : undefined,
      idempotencyKey: String(req.body?.idempotencyKey || req.header('Idempotency-Key') || randomUUID()),
      summary: String(req.body?.summary || ''),
      externalEmail: typeof req.body?.externalEmail === 'string' ? req.body.externalEmail : undefined,
      privacyAccepted: req.body?.privacyAccepted === true,
      thirdPartySharingAccepted: req.body?.thirdPartySharingAccepted === true,
      registerAccount: req.body?.registerAccount === true,
      values: req.body?.values && typeof req.body.values === 'object' ? req.body.values : {},
      submitter: req.user
        ? { userId: req.user.userId, email: req.user.email ?? null, globalRole: req.user.globalRole }
        : null,
    });
    return res.json(result);
  } catch (error) {
    if (error instanceof FormSubmitError) return res.status(error.status).json({ error: error.message });
    if (error instanceof FormRateLimitError) return res.status(429).json({ error: error.message });
    console.error('Form submit error', error);
    return res.status(500).json({ error: 'Could not submit the form' });
  }
});

export default router;
