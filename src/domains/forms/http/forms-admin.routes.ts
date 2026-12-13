import { Router } from 'express';
import { randomBytes } from 'node:crypto';
import multer from 'multer';
import { Prisma } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import {
  assertCanDeleteForm,
  assertCanManageForms,
  assertSystemAdmin,
  FormAuthError,
} from '../services/form-admin-auth.service.js';
import { assertPublishable } from '../services/form-publish.service.js';
import { issuePreviewToken } from '../services/form-preview.service.js';
import { screenFieldIds } from '../services/form-dependency.service.js';
import { clearFormLogo, copyFormLogo, formLogoIds, readFormLogo, replaceFormLogo } from '../services/form-logo.service.js';

const router = Router();
const uploadMiddleware = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

function randomCode(): string {
  const bytes = randomBytes(8);
  return Array.from(bytes, (byte) => ALPHABET[byte % ALPHABET.length]).join('');
}

function actor(req: any) {
  return { userId: req.user.userId as string, globalRole: req.user.globalRole };
}

async function withLogo<T extends { id: string }>(form: T) {
  const logos = await formLogoIds([form.id]);
  return { ...form, hasLogo: logos.has(form.id) };
}

function parseBannerColor(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const text = String(value).trim();
  if (!/^#[0-9A-Fa-f]{6}$/.test(text)) {
    throw Object.assign(new Error('Banner color must be a hex color'), { status: 400 });
  }
  return text.toUpperCase();
}

router.use(authenticateToken);

router.get('/', async (req: any, res) => {
  try {
    const workspaceId = req.query.workspaceId ? String(req.query.workspaceId) : '';
    if (workspaceId) await assertCanManageForms(actor(req).userId, actor(req).globalRole, workspaceId);
    else assertSystemAdmin(actor(req).globalRole);
    const forms = await prisma.activityForm.findMany({
      where: workspaceId ? { workspaceId } : {},
      include: {
        workspace: { select: { id: true, name: true } },
        activityType: { select: { id: true, name: true, key: true, icon: true, color: true } },
        _count: { select: { submissions: true } },
      },
      orderBy: { updatedAt: 'desc' },
    });
    const logos = await formLogoIds(forms.map((form) => form.id));
    res.json({ forms: forms.map((form) => ({ ...form, hasLogo: logos.has(form.id) })) });
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/screen-fields', async (req: any, res) => {
  try {
    const workspaceId = String(req.query.workspaceId ?? '');
    const activityTypeId = String(req.query.activityTypeId ?? '');
    await assertCanManageForms(actor(req).userId, actor(req).globalRole, workspaceId);
    const ids = await screenFieldIds(workspaceId, activityTypeId);
    const fields = await prisma.fieldDefinition.findMany({
      where: {
        id: { in: [...ids] },
        OR: [
          { type: { in: ['TEXT', 'TEXTAREA', 'NUMBER', 'DATE', 'TOGGLE', 'SINGLE_SELECT', 'MULTI_SELECT'] } },
          { key: 'DESCRIPTION' },
        ],
      },
      include: { options: { orderBy: { orderIndex: 'asc' } } },
      orderBy: { name: 'asc' },
    });
    const summary = await prisma.fieldDefinition.findFirst({ where: { key: 'SUMMARY' } });
    const rows = summary && !fields.some((field) => field.id === summary.id) ? [summary, ...fields] : fields;
    res.json({ fields: rows });
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/:id', async (req: any, res) => {
  try {
    const form = await prisma.activityForm.findUnique({ where: { id: req.params.id }, include: formInclude });
    if (!form) {
      res.status(404).json({ error: 'Form not found' });
      return;
    }
    await assertCanManageForms(actor(req).userId, actor(req).globalRole, form.workspaceId);
    res.json({ form: await withLogo(form) });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/', async (req: any, res) => {
  try {
    const body = req.body ?? {};
    const workspaceId = String(body.workspaceId ?? '');
    const activityTypeId = String(body.activityTypeId ?? '');
    const name = String(body.name ?? '').trim();
    if (!workspaceId || !activityTypeId || !name) {
      res.status(400).json({ error: 'Name, workspace, and activity type are required' });
      return;
    }
    await assertCanManageForms(actor(req).userId, actor(req).globalRole, workspaceId);
    const summary = await prisma.fieldDefinition.findFirst({ where: { key: 'SUMMARY' } });
    if (!summary) {
      res.status(409).json({ error: 'Summary field is not configured' });
      return;
    }
    const form = await prisma.$transaction(async (tx) => {
      let code = '';
      for (let attempt = 0; attempt < 5; attempt += 1) {
        code = randomCode();
        try {
          await tx.activityFormCode.create({ data: { code } });
          break;
        } catch (error) {
          if (attempt === 4 || !(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
        }
      }
      return tx.activityForm.create({
        data: {
          code,
          workspaceId,
          activityTypeId,
          name,
          createdByUserId: actor(req).userId,
          updatedByUserId: actor(req).userId,
          fields: {
            create: { fieldId: summary.id, position: 0, label: summary.name, required: true },
          },
        },
        include: formInclude,
      });
    });
    res.status(201).json({ form: await withLogo(form) });
  } catch (error) {
    sendError(res, error);
  }
});

router.put('/:id', async (req: any, res) => {
  try {
    const existing = await prisma.activityForm.findUnique({ where: { id: req.params.id } });
    if (!existing) {
      res.status(404).json({ error: 'Form not found' });
      return;
    }
    await assertCanManageForms(actor(req).userId, actor(req).globalRole, existing.workspaceId);
    const body = req.body ?? {};
    const expected = Number(body.expectedConfigVersion);
    if (body.allowRegistration === true) {
      try {
        assertSystemAdmin(actor(req).globalRole);
      } catch {
        res.status(403).json({ error: 'Only a system admin can enable registration' });
        return;
      }
    }
    const fields = Array.isArray(body.fields) ? body.fields : [];
    let bannerColor: string | null | undefined;
    try {
      bannerColor = parseBannerColor(body.bannerColor);
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Banner color must be a hex color' });
      return;
    }
    let activityTypeId = existing.activityTypeId;
    if (existing.status === 'DRAFT' && body.activityTypeId && String(body.activityTypeId) !== existing.activityTypeId) {
      const type = await prisma.activityType.findUnique({ where: { id: String(body.activityTypeId) }, select: { id: true } });
      if (!type) {
        res.status(400).json({ error: 'Activity type not found' });
        return;
      }
      activityTypeId = type.id;
    }
    const access = body.access === 'PUBLIC' ? 'PUBLIC' : 'INTERNAL';
    const thirdPartySharingEnabled = access === 'PUBLIC' && Boolean(body.thirdPartySharingEnabled);
    const thirdPartySharingParties = thirdPartySharingEnabled
      ? String(body.thirdPartySharingParties ?? '').trim() || null
      : null;
    const thirdPartySharingPurpose = thirdPartySharingEnabled
      ? String(body.thirdPartySharingPurpose ?? '').trim() || null
      : null;
    if (thirdPartySharingEnabled && (!thirdPartySharingParties || !thirdPartySharingPurpose)) {
      res.status(400).json({
        error: 'Third-party sharing requires parties and purpose before it can be enabled',
      });
      return;
    }
    const updated = await prisma.$transaction(async (tx) => {
      const changed = await tx.activityForm.updateMany({
        where: { id: existing.id, configVersion: expected },
        data: {
          name: String(body.name ?? existing.name).trim(),
          description: body.description ?? null,
          ...(bannerColor !== undefined ? { bannerColor } : {}),
          activityTypeId,
          access,
          defaultCreatorUserId: body.defaultCreatorUserId ?? null,
          defaultAssigneeUserId: body.defaultAssigneeUserId ?? null,
          allowRepeatSubmissions: Boolean(body.allowRepeatSubmissions),
          allowRegistration: actor(req).globalRole === 'SYSTEM_ADMIN' ? Boolean(body.allowRegistration) : existing.allowRegistration,
          thirdPartySharingEnabled,
          thirdPartySharingParties,
          thirdPartySharingPurpose,
          successMessage: body.successMessage ?? null,
          errorMessage: body.errorMessage ?? null,
          unavailableMessage: body.unavailableMessage ?? null,
          confirmationBody: body.confirmationBody ?? null,
          updatedByUserId: actor(req).userId,
          configVersion: { increment: 1 },
        },
      });
      if (changed.count !== 1) return null;
      await tx.activityFormField.deleteMany({ where: { formId: existing.id } });
      for (const field of fields) {
        const created = await tx.activityFormField.create({
          data: {
            formId: existing.id,
            fieldId: String(field.fieldId),
            position: Number(field.position),
            label: field.label ? String(field.label) : null,
            helpText: field.helpText ? String(field.helpText) : null,
            required: Boolean(field.required),
            defaultValue: field.defaultValue ?? undefined,
          },
        });
        const optionIds = Array.isArray(field.optionIds) ? field.optionIds : [];
        if (optionIds.length) {
          await tx.activityFormFieldOption.createMany({
            data: optionIds.map((optionId: string, index: number) => ({
              formFieldId: created.id,
              optionId: String(optionId),
              position: index,
            })),
          });
        }
      }
      return tx.activityForm.findUnique({ where: { id: existing.id }, include: formInclude });
    });
    if (!updated) {
      res.status(409).json({ error: 'This form was saved by someone else. Reload to discard your edits.' });
      return;
    }
    res.json({ form: await withLogo(updated) });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/:id/publish', async (req: any, res) => {
  try {
    const existing = await prisma.activityForm.findUnique({ where: { id: req.params.id }, include: formInclude });
    if (!existing) {
      res.status(404).json({ error: 'Form not found' });
      return;
    }
    await assertCanManageForms(actor(req).userId, actor(req).globalRole, existing.workspaceId);
    const form = await prisma.$transaction(async (tx) => {
      await assertPublishable(tx, existing);
      return tx.activityForm.update({
        where: { id: existing.id },
        data: { status: 'PUBLISHED', disabledReason: null, updatedByUserId: actor(req).userId },
        include: formInclude,
      });
    });
    res.json({ form: await withLogo(form) });
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/:id/logo', async (req: any, res) => {
  try {
    const existing = await prisma.activityForm.findUnique({ where: { id: req.params.id }, select: { id: true, workspaceId: true } });
    if (!existing) {
      res.status(404).json({ error: 'Form not found' });
      return;
    }
    await assertCanManageForms(actor(req).userId, actor(req).globalRole, existing.workspaceId);
    const file = await readFormLogo(existing.id);
    if (!file) {
      res.status(404).json({ error: 'Logo not found' });
      return;
    }
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Cache-Control', 'private, max-age=60');
    res.send(file.buffer);
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/:id/logo', uploadMiddleware.single('file'), async (req: any, res) => {
  try {
    const existing = await prisma.activityForm.findUnique({ where: { id: req.params.id }, select: { id: true, workspaceId: true } });
    if (!existing) {
      res.status(404).json({ error: 'Form not found' });
      return;
    }
    await assertCanManageForms(actor(req).userId, actor(req).globalRole, existing.workspaceId);
    const file = req.file as { buffer: Buffer; originalname: string; mimetype: string } | undefined;
    if (!file) {
      res.status(400).json({ error: 'Choose a logo file' });
      return;
    }
    await replaceFormLogo({
      formId: existing.id,
      payload: file.buffer,
      originalFileName: file.originalname,
      mimeType: file.mimetype,
      uploadedByUserId: actor(req).userId,
    });
    res.json({ hasLogo: true });
  } catch (error) {
    if (error instanceof Error && (error as { status?: number }).status === 400) {
      res.status(400).json({ error: error.message });
      return;
    }
    sendError(res, error);
  }
});

router.delete('/:id/logo', async (req: any, res) => {
  try {
    const existing = await prisma.activityForm.findUnique({ where: { id: req.params.id }, select: { id: true, workspaceId: true } });
    if (!existing) {
      res.status(404).json({ error: 'Form not found' });
      return;
    }
    await assertCanManageForms(actor(req).userId, actor(req).globalRole, existing.workspaceId);
    await clearFormLogo(existing.id);
    res.json({ hasLogo: false });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/:id/preview', async (req: any, res) => {
  try {
    const existing = await prisma.activityForm.findUnique({ where: { id: req.params.id } });
    if (!existing) {
      res.status(404).json({ error: 'Form not found' });
      return;
    }
    await assertCanManageForms(actor(req).userId, actor(req).globalRole, existing.workspaceId);
    if (Number(req.body?.expectedConfigVersion) !== existing.configVersion) {
      res.status(409).json({ error: 'Save the form before preview' });
      return;
    }
    const issued = await issuePreviewToken(existing.id);
    res.json({ token: issued.token, code: existing.code });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/:id/disable', async (req: any, res) => {
  try {
    const existing = await prisma.activityForm.findUnique({ where: { id: req.params.id } });
    if (!existing) {
      res.status(404).json({ error: 'Form not found' });
      return;
    }
    await assertCanManageForms(actor(req).userId, actor(req).globalRole, existing.workspaceId);
    const form = await prisma.activityForm.update({
      where: { id: existing.id },
      data: { status: 'DISABLED', disabledReason: 'Disabled by an administrator', updatedByUserId: actor(req).userId },
    });
    res.json({ form });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/:id/duplicate', async (req: any, res) => {
  try {
    const existing = await prisma.activityForm.findUnique({ where: { id: req.params.id }, include: formInclude });
    if (!existing) {
      res.status(404).json({ error: 'Form not found' });
      return;
    }
    await assertCanManageForms(actor(req).userId, actor(req).globalRole, existing.workspaceId);
    const form = await prisma.$transaction(async (tx) => {
      let code = '';
      for (let attempt = 0; attempt < 5; attempt += 1) {
        code = randomCode();
        try {
          await tx.activityFormCode.create({ data: { code } });
          break;
        } catch (error) {
          if (attempt === 4 || !(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
        }
      }
      return tx.activityForm.create({
        data: {
          code,
          workspaceId: existing.workspaceId,
          activityTypeId: existing.activityTypeId,
          name: `${existing.name} (Copy)`,
          description: existing.description,
          bannerColor: existing.bannerColor,
          access: existing.access,
          status: 'DRAFT',
          defaultCreatorUserId: existing.defaultCreatorUserId,
          defaultAssigneeUserId: existing.defaultAssigneeUserId,
          allowRepeatSubmissions: existing.allowRepeatSubmissions,
          allowRegistration: false,
          thirdPartySharingEnabled: existing.thirdPartySharingEnabled,
          thirdPartySharingParties: existing.thirdPartySharingParties,
          thirdPartySharingPurpose: existing.thirdPartySharingPurpose,
          successMessage: existing.successMessage,
          errorMessage: existing.errorMessage,
          unavailableMessage: existing.unavailableMessage,
          confirmationBody: existing.confirmationBody,
          createdByUserId: actor(req).userId,
          updatedByUserId: actor(req).userId,
          fields: {
            create: existing.fields.map((field) => ({
              fieldId: field.fieldId,
              position: field.position,
              label: field.label,
              helpText: field.helpText,
              required: field.required,
              defaultValue: field.defaultValue ?? undefined,
              options: { create: field.options.map((option) => ({ optionId: option.optionId, position: option.position })) },
            })),
          },
        },
        include: formInclude,
      });
    });
    await copyFormLogo(existing.id, form.id);
    res.status(201).json({ form: await withLogo(form) });
  } catch (error) {
    sendError(res, error);
  }
});

router.delete('/:id', async (req: any, res) => {
  try {
    const existing = await prisma.activityForm.findUnique({
      where: { id: req.params.id },
      include: { _count: { select: { submissions: true } } },
    });
    if (!existing) {
      res.status(404).json({ error: 'Form not found' });
      return;
    }
    await assertCanDeleteForm(actor(req).userId, actor(req).globalRole, existing.workspaceId);
    await clearFormLogo(existing.id);
    await prisma.$transaction(async (tx) => {
      await tx.activityForm.delete({ where: { id: existing.id } });
      await tx.activityFormCode.update({ where: { code: existing.code }, data: { retiredAt: new Date() } });
    });
    res.json({ deleted: true, code: existing.code, activitiesKept: existing._count.submissions });
  } catch (error) {
    sendError(res, error);
  }
});

const formInclude = {
  fields: { orderBy: { position: 'asc' as const }, include: { field: true, options: { orderBy: { position: 'asc' as const } } } },
} satisfies Prisma.ActivityFormInclude;

function sendError(res: any, error: unknown) {
  if (error instanceof FormAuthError || error instanceof Error && (error.name === 'FormPublishError' || error.name === 'FormDependencyError')) {
    res.status(error instanceof FormAuthError ? error.status : 409).json({ error: error.message });
    return;
  }
  console.error('[forms admin]', error);
  res.status(500).json({ error: 'Form update failed' });
}

export default router;
