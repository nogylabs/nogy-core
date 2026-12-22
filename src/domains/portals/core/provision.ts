import { randomUUID } from 'node:crypto';
import { Prisma, type PortalType, type WorkspacePortal } from '@prisma/client';
import { provisionServiceGoals } from '../../../platform/config/service-desk-sla-defaults.js';
import { portalKey } from './path-resolution.js';
import { RegistryError } from './validation.js';

type Tx = Prisma.TransactionClient;

const reservedSlugs = new Set([
  'articles', 'requests', 'login', 'sign-in', 'search', 'help', 'docs', 'support',
  'new', 'mine', 'tree', 'files', 'o', 'preview', 'assets',
]);

export function eligiblePortalType(type: string): type is PortalType {
  return type === 'DOCUMENTATION' || type === 'SERVICE_DESK';
}

export function slugFromName(name: string): string {
  let slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80).replace(/-+$/g, '');
  if (!portalKey.test(slug)) slug = 'portal';
  if (reservedSlugs.has(slug)) slug = `${slug}-space`.slice(0, 80);
  return slug;
}

export function assertPortalSlug(slug: string) {
  if (!portalKey.test(slug) || slug.length > 80) throw new RegistryError(422, 'Use letters, numbers and single hyphens for the portal slug');
  if (reservedSlugs.has(slug)) throw new RegistryError(409, 'This slug is reserved. Choose another slug.');
}

export async function lockSlugReservations(tx: Tx, directory: PortalType, slugs: string[]) {
  for (const slug of [...new Set(slugs.filter(Boolean))].sort()) {
    await tx.$queryRaw`SELECT id FROM "PortalSlugReservation" WHERE directory = ${directory}::"PortalType" AND "normalizedSlug" = ${slug} FOR UPDATE`;
  }
}

export async function claimDirectorySlug(
  tx: Tx,
  directory: PortalType,
  preferred: string,
  portalId?: string,
) {
  assertPortalSlug(preferred);
  let candidate = preferred;
  for (let n = 2; n <= 50; n += 1) {
    await lockSlugReservations(tx, directory, [candidate]);
    const reserved = await tx.portalSlugReservation.findUnique({
      where: { directory_normalizedSlug: { directory, normalizedSlug: candidate } },
    });
    const current = await tx.workspacePortal.findUnique({
      where: { type_slug: { type: directory, slug: candidate } },
      select: { id: true },
    });
    const reservationFree = !reserved || reserved.portalId === portalId || (reserved.expiresAt && reserved.expiresAt <= new Date());
    const currentFree = !current || current.id === portalId;
    if (reservationFree && currentFree) {
      if (!reserved) {
        const claimed = await tx.$queryRaw<Array<{ id: string }>>`
          INSERT INTO "PortalSlugReservation" ("id", "directory", "normalizedSlug", "reservedAt")
          VALUES (${randomUUID()}, ${directory}::"PortalType", ${candidate}, CURRENT_TIMESTAMP)
          ON CONFLICT ("directory", "normalizedSlug") DO NOTHING
          RETURNING id`;
        if (!claimed.length) {
          if (portalId) throw new RegistryError(409, 'This slug is unavailable. Choose another slug.');
          candidate = `${preferred.slice(0, 70)}-${n}`;
          continue;
        }
      }
      return candidate;
    }
    if (portalId) throw new RegistryError(409, 'This slug is unavailable. Choose another slug.');
    candidate = `${preferred.slice(0, 70)}-${n}`;
  }
  throw new RegistryError(409, 'This slug is unavailable. Choose another slug.');
}

export async function rememberDirectorySlug(
  tx: Tx,
  directory: PortalType,
  slug: string,
  portalId: string,
  workspaceId: string,
) {
  if (directory==='SERVICE_DESK' && !await tx.portalSlugReservation.count({where:{directory:'DOCUMENTATION',portalId}})) {
    const alias=await claimDirectorySlug(tx,'DOCUMENTATION',slugFromName(slug));
    await rememberDirectorySlug(tx,'DOCUMENTATION',alias,portalId,workspaceId);
  }
  await tx.portalSlugReservation.upsert({
    where: { directory_normalizedSlug: { directory, normalizedSlug: slug } },
    create: { directory, normalizedSlug: slug, portalId, workspaceId },
    update: { portalId, workspaceId, expiresAt: null },
  });
}

export async function provisionWorkspacePortal(
  tx: Tx,
  workspace: { id: string; name: string; type: string; slug: string; organisationScope?: string | null },
  actorId?: string,
): Promise<WorkspacePortal | null> {
  if (!eligiblePortalType(workspace.type)) return null;
  const existing = await tx.workspacePortal.findUnique({ where: { workspaceId: workspace.id } });
  if (existing) return existing;
  const slug = await claimDirectorySlug(tx, workspace.type, slugFromName(workspace.name));
  const portal = await tx.workspacePortal.create({
    data: {
      workspaceId: workspace.id,
      name: workspace.name,
      type: workspace.type,
      slug,
      mode: workspace.type === 'DOCUMENTATION' ? 'PUBLIC' : 'CUSTOMER', portalAccess: workspace.type === 'DOCUMENTATION' ? 'PUBLIC' : 'OPEN',
      desiredEnabled: false,
    },
  });
  await rememberDirectorySlug(tx, workspace.type, slug, portal.id, workspace.id);
  if (workspace.type === 'SERVICE_DESK' || workspace.type === 'DOCUMENTATION') {
    if (workspace.type === 'SERVICE_DESK' && actorId) await provisionServiceGoals(tx, workspace.id, { id: portal.id, actorId });
    const scope = workspace.organisationScope ?? (await tx.workspace.findUniqueOrThrow({
      where: { id: workspace.id },
      select: { organisationScope: true },
    })).organisationScope;
    if (scope !== 'LEGACY') {
      const organisations = await tx.customerOrganization.findMany({
        where: {
          catalogueKey: { not: null },
          workspaces: scope === 'ALL' ? { none: { workspaceId: workspace.id } } : { some: { workspaceId: workspace.id } },
        },
        select: { id: true, name: true },
      });
      if (organisations.length) {
        await tx.organizationPortal.createMany({
          data: organisations.map((o) => ({ portalId: portal.id, organizationId: o.id, brandName: o.name })),
          skipDuplicates: true,
        });
      }
    }
  }
  return portal;
}
