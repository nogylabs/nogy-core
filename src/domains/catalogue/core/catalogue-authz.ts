import prisma from '../../../platform/persistence/prisma.js';
import { isAdminOrSystemAdmin } from '../../access-control/policies/index.js';
import { kindToEntityType } from './catalogue-types.js';

export type CatalogueEntityKind = 'product' | 'service' | 'component';

export function canManageCatalogueGlobally(globalRole?: string): boolean {
  return isAdminOrSystemAdmin(globalRole);
}

export async function isCatalogueKindManager(
  kind: CatalogueEntityKind,
  userId: string,
): Promise<boolean> {
  if (kind === 'component') return false;
  const row = await prisma.catalogueKindManager.findUnique({
    where: { userId_kind: { userId, kind: kindToEntityType(kind) } },
    select: { userId: true },
  });
  return Boolean(row);
}

export async function isCatalogueEntityEditor(
  _kind: CatalogueEntityKind,
  entityId: string,
  userId: string,
): Promise<boolean> {
  const row = await prisma.catalogueEditor.findUnique({
    where: { entityId_userId: { entityId, userId } },
    select: { userId: true },
  });
  return Boolean(row);
}

/** Admin/System Admin, kind-wide manager (P/S), or assigned entity editor. */
export async function canEditCatalogueEntity(
  kind: CatalogueEntityKind,
  entityId: string,
  userId: string,
  globalRole?: string,
): Promise<boolean> {
  if (canManageCatalogueGlobally(globalRole)) return true;
  if (await isCatalogueKindManager(kind, userId)) return true;
  return isCatalogueEntityEditor(kind, entityId, userId);
}

/** Relation mutation allowed if editor on either endpoint (or global/kind manage). */
export async function canEditCatalogueRelation(
  left: { kind: CatalogueEntityKind; id: string },
  right: { kind: CatalogueEntityKind; id: string },
  userId: string,
  globalRole?: string,
): Promise<boolean> {
  if (canManageCatalogueGlobally(globalRole)) return true;
  const [leftKind, rightKind, a, b] = await Promise.all([
    isCatalogueKindManager(left.kind, userId),
    isCatalogueKindManager(right.kind, userId),
    isCatalogueEntityEditor(left.kind, left.id, userId),
    isCatalogueEntityEditor(right.kind, right.id, userId),
  ]);
  return leftKind || rightKind || a || b;
}
