import { workspaceScreenPath } from '../../../platform/routing/canonical-path.js';
class ReservedWorkspaceKey extends Error {}
import { provisionServiceGoals } from '../../../platform/config/service-desk-sla-defaults.js';
import { provisionWorkspacePortal } from '../../portals/core/provision.js';
import { RegistryError } from '../../portals/core/validation.js';
import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { allocateRoutedIdentity } from '../../../platform/routing/route-code.js';
import { getWorkspaceTemplate } from '../../../platform/config/workspace-templates.js';
import { cloneWorkspaceSchemes } from '../../../domains/workspaces/cloning/clone-workspace-schemes.js';
import { seedDefaultSpaceKanbanBoard } from '../../boards/shared/board-default-kanban-columns.js';
import { ensureDefaultMatrixForWorkspace } from '../../../platform/seeding/seeds/workspace-permission-matrix.seed.js';
import { isAdmin, isAdminOrSystemAdmin, isSystemAdmin } from '../../../domains/access-control/policies/index.js';
import {
  assertCan,
  assertCanPurgeWorkspace,
  assertCanRestoreWorkspace,
  assertWorkspaceReadable,
  listDiscoverableWorkspaceIds,
  listWorkspaceIdsForGovernanceListing,
  type GovernanceLifecycleFilter,
} from '../../../platform/authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import { getConfigEditCapability } from '../services/workspace-config-edit-authz.service.js';
import { buildWorkspacePurgePreview } from '../services/workspace-purge-preview.service.js';
import { executeWorkspacePurge } from '../services/workspace-purge.service.js';
import {
  assertWorkspaceTypeAllowed,
  portfolioChildCreateAllowedTypes,
  resolveWorkspaceCreationPolicy,
  type WorkspaceCreationPolicy,
} from '../core/workspace-creation-policy.js';
import { resolvePortfolioTemplateForCreate } from '../core/portfolio-template-policy.js';
import {
  allowedParentTypesForChild,
  listCustomParentCandidates,
  listDevelopmentParentCandidates,
} from '../core/workspace-parent-candidates.policy.js';
import {
  canLinkOrphanUnderPortfolio,
  canManagePortfolioChildren,
} from '../core/workspace-portfolio-child-auth.js';
import {
  backfillGuestsOnNewChild,
  listPortfolioRollupChildWorkspaceIds,
  recalcGuestsOnChildReparent,
} from '../services/workspace-membership-sync.service.js';
import {
  ActivityKeyAllocationError,
  createWorkspaceActivityCounter,
  resyncCounterAfterSlugChange,
  rewriteActivityKeysForSlugChange,
} from '../../activities/services/activity-key-allocation.service.js';
import { findSchemeTypeKeyOverlap } from '../services/workspace-scheme-type-overlap.js';
import { listLinkableChildCandidates } from '../services/workspace-linkable-children.service.js';

const router = Router();

/** NG-736 / NGB-075 — active wiki page totals per workspace (via WikiSpace). */
async function wikiPageCountsByWorkspaceIds(ids: string[]): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (ids.length === 0) return map;
  const spaces = await prisma.wikiSpace.findMany({
    where: { workspaceId: { in: ids }, deletedAt: null },
    select: {
      workspaceId: true,
      _count: { select: { pages: { where: { archivedAt: null } } } },
    },
  });
  for (const s of spaces) {
    map.set(s.workspaceId, (map.get(s.workspaceId) ?? 0) + s._count.pages);
  }
  return map;
}

function sendAuthzError(res: any, err: unknown): boolean {
  if (err instanceof WorkspaceAuthzError) {
    const code = err.statusCode === 404 ? 404 : err.statusCode === 400 ? 400 : 403;
    res.status(code).json({ success: false, message: err.message });
    return true;
  }
  return false;
}

async function resolveOwnerUserId(preferredUserId?: string | null): Promise<string> {
  if (preferredUserId) return preferredUserId;
  const fallback = await prisma.user.findFirst({ orderBy: { createdAt: 'asc' }, select: { id: true } });
  if (!fallback) {
    throw new Error('NG-088: cannot resolve workspace owner — no users exist');
  }
  return fallback.id;
}

function parseGovernanceLifecycleQuery(req: any): GovernanceLifecycleFilter | null {
  const raw = String(req.query?.lifecycle ?? '').toLowerCase();
  if (raw === 'all' || raw === 'active' || raw === 'archived') {
    return raw === 'all' ? 'ALL' : raw === 'active' ? 'ACTIVE' : 'ARCHIVED';
  }
  return null;
}

// Get all workspaces — NG-044 discovery filter; NG-091 governance ?lifecycle= for admins
router.get('/', async (req: any, res) => {
  try {
    const userId = req.user.userId;
    const globalRole = req.user.globalRole;

    const governanceLifecycle = parseGovernanceLifecycleQuery(req);
    const isGovernanceList =
      Boolean(governanceLifecycle) && (isSystemAdmin(globalRole) || isAdmin(globalRole));
    const ids = isGovernanceList
      ? await listWorkspaceIdsForGovernanceListing(userId, globalRole, governanceLifecycle!)
      : await listDiscoverableWorkspaceIds(userId, globalRole);
    if (ids.length === 0) {
      return res.json([]);
    }

    const baseSelect = {
      id: true,
      name: true,
      slug: true,
      type: true,
      parentId: true,
      parent: { select: { id: true, name: true } },
      path: true,
      description: true,
      createdAt: true,
      updatedAt: true,
      _count: {
        select: {
          activities: true,
          memberships: true,
          boards: true,
          whiteboards: { where: { archivedAt: null } },
        },
      },
      ownerUserId: true,
      visibility: true,
      lifecycleStatus: true,
      memberships: {
        where: { role: 'MANAGER' },
        take: 1,
        select: {
          user: {
            select: { id: true, fullName: true, email: true },
          },
        },
      },
    } as const;

    const rows = await prisma.workspace.findMany({
      where: { id: { in: ids } },
      select: isGovernanceList
        ? {
            ...baseSelect,
            activityTypeScheme: { select: { id: true, name: true } },
            screenScheme: { select: { id: true, name: true } },
            activityFlowSchema: { select: { id: true, name: true } },
          }
        : baseSelect,
      orderBy: { createdAt: 'asc' },
    });

    const wikiPagesByWs = await wikiPageCountsByWorkspaceIds(ids);

    const workspaces = rows.map((row: any) => {
      const { memberships, activityTypeScheme, screenScheme, activityFlowSchema, ...w } = row;
      return {
        ...w,
        canonicalPath: workspaceScreenPath(w.slug),
        _count: {
          ...w._count,
          wikiPages: wikiPagesByWs.get(w.id) ?? 0,
        },
        owner: memberships[0]?.user ?? null,
        ...(isGovernanceList
          ? {
              linkedSchemes: {
                activityTypeScheme: activityTypeScheme
                  ? { id: activityTypeScheme.id, name: activityTypeScheme.name }
                  : null,
                screenScheme: screenScheme ? { id: screenScheme.id, name: screenScheme.name } : null,
                activityFlowSchema: activityFlowSchema
                  ? { id: activityFlowSchema.id, name: activityFlowSchema.name }
                  : null,
              },
            }
          : {}),
      };
    });

    res.json(workspaces);
  } catch (error) {
    console.error('Get workspaces error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// GET /api/workspaces/parent-candidates — NG-606 DEVELOPMENT; NG-761 CUSTOM; NG-775 OPS|BIZ_DEV|MARKETING
router.get('/parent-candidates', async (req: any, res) => {
  try {
    const type = typeof req.query.type === 'string' ? req.query.type.trim().toUpperCase() : 'DEVELOPMENT';
    const portfolioParentTypes = new Set(['DEVELOPMENT', 'OPS', 'BIZ_DEV', 'MARKETING', 'SERVICE_DESK', 'DOCUMENTATION']);
    if (!portfolioParentTypes.has(type) && type !== 'CUSTOM') {
      return res.status(400).json({
        success: false,
        message: 'Supported types: DEVELOPMENT, OPS, BIZ_DEV, MARKETING, CUSTOM, SERVICE_DESK, DOCUMENTATION',
      });
    }
    const userId = req.user.userId as string;
    const globalRole = req.user.globalRole as string | undefined;
    const items =
      type === 'CUSTOM'
        ? await listCustomParentCandidates(userId, globalRole)
        : await listDevelopmentParentCandidates(userId, globalRole);
    return res.json(items);
  } catch (error) {
    console.error('Get parent candidates error:', error);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// GET /api/workspaces/creation-policy — NGB-046
router.get('/creation-policy', async (req: any, res) => {
  try {
    const policy = await resolveWorkspaceCreationPolicy(req.user?.globalRole);
    res.json(policy);
  } catch (error) {
    console.error('Get workspace creation policy error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// Create new workspace
router.post('/', async (req: any, res) => {
  try {
    const userId = req.user.userId;
    const globalRole = req.user.globalRole;

    const policy = await resolveWorkspaceCreationPolicy(globalRole);
    if (!policy.canCreate) {
      return res.status(403).json({ success: false, message: 'You are not allowed to create workspaces' });
    }

    const { name, key, type, description, parentId, ownerId, visibility, portfolioTemplate } = req.body as {
      name?: string;
      key?: string;
      type?: string;
      description?: string;
      parentId?: string;
      ownerId?: string;
      /** NG-088 — OPEN | PRIVATE; defaults OPEN */
      visibility?: 'OPEN' | 'PRIVATE';
      /** NG-402-P3 — SAFE_FULL | SAFE_BASIC | WATERFALL when type = PORTFOLIO */
      portfolioTemplate?: string;
    };

    if (!name || !key) {
      return res.status(400).json({ success: false, message: 'Name and key are required' });
    }

    // Validate key format
    if (!/^[A-Z0-9]{1,12}$/.test(key)) {
      return res.status(400).json({ 
        success: false, 
        message: 'Key must be uppercase letters/numbers only, max 12 characters' 
      });
    }

    // Check if slug (key) already exists
    const existing = await prisma.workspace.findUnique({
      where: { slug: key },
    });

    if (existing) {
      return res.status(409).json({ success: false, message: 'Workspace key already exists' });
    }

    // Calculate path and rootId
    let path = `/${key.toLowerCase()}`;
    let rootId: string | null = null;

    // NG-775-P5.a — portfolio owner/manager may create child types under their portfolio
    let effectivePolicy: WorkspaceCreationPolicy = policy;
    if (parentId) {
      const parentPreview = await prisma.workspace.findUnique({
        where: { id: parentId },
        select: { id: true, type: true },
      });
      if (
        parentPreview?.type === 'PORTFOLIO' &&
        (await canManagePortfolioChildren(userId, globalRole, parentId))
      ) {
        effectivePolicy = {
          canCreate: true,
          allowedTypes: portfolioChildCreateAllowedTypes(),
        };
      }
    }

    const typeError = assertWorkspaceTypeAllowed(effectivePolicy, type);
    if (typeError) {
      return res.status(400).json({ success: false, message: typeError });
    }

    const workspaceType = (type as any) || 'DEVELOPMENT';

    if (parentId) {
      const parent = await prisma.workspace.findUnique({ where: { id: parentId } });
      if (!parent) {
        return res.status(404).json({ success: false, message: 'Parent workspace not found' });
      }
      const allowedParents = allowedParentTypesForChild(workspaceType);
      if (!allowedParents) {
        return res.status(400).json({
          success: false,
          message: `${workspaceType} workspaces cannot have a parent`,
        });
      }
      if (!allowedParents.includes(parent.type)) {
        return res.status(400).json({
          success: false,
          message: `${workspaceType} parent must be one of: ${allowedParents.join(', ')}`,
        });
      }
      try {
        await assertWorkspaceReadable(userId, globalRole, parentId);
      } catch (err) {
        if (sendAuthzError(res, err)) return;
        throw err;
      }
      path = `${parent.path}/${key.toLowerCase()}`;
      rootId = parent.rootId || parent.id;
    }

    const portfolioResolved = resolvePortfolioTemplateForCreate(workspaceType, portfolioTemplate);
    if (!portfolioResolved.ok) {
      return res.status(400).json({ success: false, message: portfolioResolved.message });
    }
    const portfolioTemplateValue = portfolioResolved.value;

    // NG-775-P8 — portfolio owner/manager may assign any ACTIVE user as child owner;
    // admins already could; other creators stay forced to self.
    let mayChooseOwner = isAdminOrSystemAdmin(globalRole);
    if (!mayChooseOwner && parentId) {
      mayChooseOwner = await canManagePortfolioChildren(userId, globalRole, parentId);
    }
    let effectiveOwnerId = userId;
    if (mayChooseOwner) {
      if (ownerId) {
        const ownerRow = await prisma.user.findUnique({
          where: { id: ownerId,globalRole:{not:'CUSTOMER'} },
          select: { id: true, lifecycleStatus: true },
        });
        if (!ownerRow || ownerRow.lifecycleStatus !== 'ACTIVE') {
          return res.status(400).json({
            success: false,
            message: 'Owner must be an active user',
          });
        }
        // NG-775-P8 — any ACTIVE system user (incl. ADMIN / SYSTEM_ADMIN) may be child owner.
        effectiveOwnerId = ownerRow.id;
      } else {
        effectiveOwnerId = userId;
      }
    }
    const ownerUserId = await resolveOwnerUserId(effectiveOwnerId);

    const visibilityEnum =
      (visibility === 'PRIVATE' || (visibility == null && workspaceType === 'SERVICE_DESK')) ? ('PRIVATE' as const) : visibility === 'OPEN' ? ('OPEN' as const) : undefined;

    // Create workspace + activity key counter (NG-734-P9)
    const {workspace,template,clonedSchemes} = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "PortalPolicy" WHERE id = 'INSTANCE' FOR UPDATE`;
          const publicKey = key.toLowerCase();
          const reservation = await tx.portalKeyReservation.findUnique({where:{publicKey}});
          if ((reservation && reservation.workspaceId !== undefined) ||
            await tx.workspacePortal.findFirst({where:{publicKey,},select:{id:true}}))
            throw new ReservedWorkspaceKey();
      const routedWorkspace = await allocateRoutedIdentity(tx.workspace);
      const created = await tx.workspace.create({
        data: {
          id: routedWorkspace.id,
          routeCode: routedWorkspace.routeCode,
          name,
          slug: key,
          organisationScope:(workspaceType==='SERVICE_DESK'||workspaceType==='DOCUMENTATION')?'SELECTED':'LEGACY',
          type: workspaceType,
          parentId: parentId || null,
          rootId,
          path,
          description: description?.trim() || null,
          ownerUserId,
          ...(visibilityEnum ? { visibility: visibilityEnum } : {}),
          ...(portfolioTemplateValue ? { portfolioTemplate: portfolioTemplateValue } : {}),
        },
      });
      await createWorkspaceActivityCounter(tx, created.id);
      if(workspaceType==='SERVICE_DESK'){
        const routedQueue = await allocateRoutedIdentity(tx.board);
        await tx.board.create({data:{id:routedQueue.id,routeCode:routedQueue.routeCode,name:'Queue',type:'QUEUE',workspaceId:created.id,ownerUserId,
          configuration:{filter:'All',sort:'Newest',columns:['Organisation','Status','SLAs'],requestTypeIds:[],dataSource:{version:1,mode:'ALL'}}}});
      }
      const workspace = created;

      await tx.workspaceMembership.upsert({
        where: {
          workspaceId_userId: { workspaceId: workspace.id, userId: ownerUserId },
        },
        create: {
          workspaceId: workspace.id,
          userId: ownerUserId,
          role: 'MANAGER',
        },
        update: { role: 'MANAGER' },
      });

      await ensureDefaultMatrixForWorkspace(workspace.id, tx);

      // Check if this workspace type has a template
      const template = getWorkspaceTemplate(workspaceType, portfolioTemplateValue);
      let clonedSchemes = null;

      if (template) {
        console.log(
          `🔄 Workspace type ${workspaceType}${portfolioTemplateValue ? ` (${portfolioTemplateValue})` : ''} has a template, starting cloning...`,
        );
        clonedSchemes = await cloneWorkspaceSchemes(
          tx,
          workspace.id,
          workspaceType,
          key,
          portfolioTemplateValue,
        );

        // Update workspace with cloned scheme IDs
        await tx.workspace.update({
          where: { id: workspace.id },
          data: {
            activityTypeSchemeId: clonedSchemes.activityTypeSchemeId,
            screenSchemeId: clonedSchemes.screenSchemeId,
            activityFlowSchemaId: clonedSchemes.flowSchemaId,
          },
        });

        if (workspaceType === 'SERVICE_DESK') await provisionServiceGoals(tx,workspace.id);
        await provisionWorkspacePortal(tx, { id: workspace.id, name: workspace.name, type: workspace.type, slug: workspace.slug, organisationScope: workspace.organisationScope }, ownerUserId);
        console.log(`✅ Workspace ${key} configured with cloned schemes`);
      } else {
        console.log(`ℹ️  Workspace type ${workspaceType} has no template, user must configure manually`);
        await provisionWorkspacePortal(tx, { id: workspace.id, name: workspace.name, type: workspace.type, slug: workspace.slug, organisationScope: workspace.organisationScope }, ownerUserId);
      }

      return { workspace, template, clonedSchemes };
    }, { timeout: 30000 });

    try {
      if(workspaceType!=='SERVICE_DESK' && workspaceType!=='DOCUMENTATION') await seedDefaultSpaceKanbanBoard(workspace.id, workspace.slug, ownerUserId);
    } catch (seedErr) {
      console.error('⚠️  Default Kanban board seed failed (workspace still created):', seedErr);
    }

    if (
      (workspaceType === 'DEVELOPMENT' ||
        workspaceType === 'OPS' ||
        workspaceType === 'SERVICE_DESK' ||
        workspaceType === 'DOCUMENTATION' ||
        workspaceType === 'BIZ_DEV' ||
        workspaceType === 'MARKETING') &&
      parentId
    ) {
      try {
        await backfillGuestsOnNewChild(workspace.id, parentId, userId);
      } catch (syncErr) {
        console.error('⚠️  Portfolio guest backfill failed (workspace still created):', syncErr);
      }
    }

    res.status(201).json({
      success: true,
      message: 'Workspace created',
      workspace: {
        canonicalPath: workspaceScreenPath(workspace.slug),
        id: workspace.id,
        name: workspace.name,
        slug: workspace.slug,
        type: workspace.type,
        visibility: workspace.visibility,
        portfolioTemplate: workspace.portfolioTemplate,
        path: workspace.path,
      },
      hasTemplate: !!template,
      schemesCloned: clonedSchemes !== null,
    });
  } catch (error) {
    if(error instanceof ReservedWorkspaceKey) return res.status(409).json({success:false,message:'Workspace key is reserved'});
    if(error instanceof RegistryError) return res.status(error.status).json({success:false,code:'WORKSPACE_CREATE_FAILED',message:error.message});
    console.error('Create workspace error:', error);
    res.status(500).json({ success: false, code: 'WORKSPACE_CREATE_FAILED', message: 'Workspace creation failed. No workspace or schemes were saved. Please try again.' });
  }
});

// GET /api/workspaces/:id/linkable-child-candidates — NG-775-P5.a orphan link picker
router.get('/:id/linkable-child-candidates', async (req: any, res) => {
  try {
    const { id: portfolioId } = req.params;
    const userId = req.user.userId as string;
    const globalRole = req.user.globalRole as string | undefined;

    const portfolio = await prisma.workspace.findUnique({
      where: { id: portfolioId },
      select: { id: true, type: true },
    });
    if (!portfolio || portfolio.type !== 'PORTFOLIO') {
      return res.status(400).json({
        success: false,
        message: 'Linkable candidates require a Portfolio workspace',
      });
    }

    try {
      await assertWorkspaceReadable(userId, globalRole, portfolioId);
    } catch (err) {
      if (sendAuthzError(res, err)) return;
      throw err;
    }

    if (!(await canManagePortfolioChildren(userId, globalRole, portfolioId))) {
      return res.status(403).json({
        success: false,
        message: 'Only portfolio owners, managers, or admins can link child workspaces',
      });
    }

    const items = await listLinkableChildCandidates(portfolioId, userId, globalRole);
    return res.json({
      canManage: true,
      allowedChildTypes: portfolioChildCreateAllowedTypes(),
      items,
    });
  } catch (error) {
    console.error('Get linkable child candidates error:', error);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// GET /api/workspaces/:id/child-workspaces — NG-606 Ph9 / NG-762 PORTFOLIO → DEVELOPMENT|CUSTOM children (discoverable)
router.get('/:id/child-workspaces', async (req: any, res) => {
  try {
    const { id: portfolioId } = req.params;
    const userId = req.user.userId as string;
    const globalRole = req.user.globalRole as string | undefined;

    const portfolio = await prisma.workspace.findUnique({
      where: { id: portfolioId },
      select: { id: true, type: true },
    });
    if (!portfolio || portfolio.type !== 'PORTFOLIO') {
      return res.status(400).json({
        success: false,
        message: 'Child workspaces listing requires a Portfolio workspace',
      });
    }

    try {
      await assertWorkspaceReadable(userId, globalRole, portfolioId);
    } catch (err) {
      if (sendAuthzError(res, err)) return;
      throw err;
    }

    const childIds = await listPortfolioRollupChildWorkspaceIds(portfolioId);
    if (childIds.length === 0) {
      return res.json([]);
    }

    const discoverable = new Set(await listDiscoverableWorkspaceIds(userId, globalRole));
    const visibleIds = childIds.filter((cid) => discoverable.has(cid));
    if (visibleIds.length === 0) {
      return res.json([]);
    }

    const baseSelect = {
      id: true,
      name: true,
      slug: true,
      type: true,
      parentId: true,
      parent: { select: { id: true, name: true } },
      path: true,
      description: true,
      createdAt: true,
      updatedAt: true,
      _count: {
        select: {
          activities: true,
          memberships: true,
          boards: true,
          whiteboards: { where: { archivedAt: null } },
        },
      },
      ownerUserId: true,
      visibility: true,
      lifecycleStatus: true,
      memberships: {
        where: { role: 'MANAGER' },
        take: 1,
        select: {
          user: {
            select: { id: true, fullName: true, email: true },
          },
        },
      },
    } as const;

    const rows = await prisma.workspace.findMany({
      where: { id: { in: visibleIds } },
      select: baseSelect,
      orderBy: { createdAt: 'asc' },
    });

    const wikiPagesByWs = await wikiPageCountsByWorkspaceIds(visibleIds);

    const workspaces = rows.map((row: any) => {
      const { memberships, ...w } = row;
      return {
        ...w,
        canonicalPath: workspaceScreenPath(w.slug),
        _count: {
          ...w._count,
          wikiPages: wikiPagesByWs.get(w.id) ?? 0,
        },
        owner: memberships[0]?.user ?? null,
      };
    });

    return res.json(workspaces);
  } catch (error) {
    console.error('Get child workspaces error:', error);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// Get workspace by ID
router.get('/:id', async (req: any, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.userId;
    const globalRole = req.user.globalRole;

    const workspace = await prisma.workspace.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        slug: true,
        type: true,
        parentId: true,
        path: true,
        description: true,
        ownerUserId: true,
        visibility: true,
        lifecycleStatus: true,
        createdAt: true,
        updatedAt: true,
        memberships: {
          where: { role: 'MANAGER' },
          take: 1,
          select: {
            userId: true,
            user: { select: { id: true, fullName: true, email: true } },
          },
        },
      },
    });
    
    if (!workspace) {
      return res.status(404).json({ success: false, message: 'Workspace not found' });
    }

    try {
      await assertWorkspaceReadable(userId, globalRole, id);
    } catch (err) {
      if (sendAuthzError(res, err)) return;
      throw err;
    }

    const { memberships, ...rest } = workspace;
    res.json({
      ...rest,
      canonicalPath: workspaceScreenPath(rest.slug),
      owner: memberships[0]?.user ?? null,
    });
  } catch (error) {
    console.error('Get workspace error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// Update workspace
router.patch('/:id', async (req: any, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.userId;
    const globalRole = req.user.globalRole;

    const { name, key, description, parentId, ownerId, visibility, lifecycleStatus } = req.body as {
      name?: string;
      key?: string;
      description?: string;
      parentId?: string | null;
      ownerId?: string;
      visibility?: 'OPEN' | 'PRIVATE';
      lifecycleStatus?: 'ACTIVE' | 'ARCHIVED';
    };

    const existing = await prisma.workspace.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Workspace not found' });
    }

    const restoring =
      lifecycleStatus === 'ACTIVE' && existing.lifecycleStatus === 'ARCHIVED';
    const archiving =
      lifecycleStatus === 'ARCHIVED' && existing.lifecycleStatus === 'ACTIVE';

    if (restoring) {
      try {
        await assertCanRestoreWorkspace(userId, globalRole, id);
      } catch (err) {
        if (sendAuthzError(res, err)) return;
        throw err;
      }
      const hasOtherUpdates =
        name !== undefined ||
        key !== undefined ||
        description !== undefined ||
        parentId !== undefined ||
        ownerId !== undefined ||
        visibility !== undefined;
      if (hasOtherUpdates) {
        return res.status(400).json({
          success: false,
          message: 'Restore may not be combined with other workspace updates in one request',
        });
      }
    } else {
      try {
        await assertCan(userId, globalRole, id, 'CONFIGURE_WORKSPACE', { directResource: true });
      } catch (err) {
        if (sendAuthzError(res, err)) return;
        throw err;
      }
    }

    const finalSlug = key !== undefined ? key : existing.slug;
    const finalParentId =
      parentId !== undefined ? (parentId === '' || parentId === null ? null : parentId) : existing.parentId;

    if (key !== undefined) {
      if (!/^[A-Z0-9]{1,12}$/.test(finalSlug)) {
        return res.status(400).json({
          success: false,
          message: 'Key must be uppercase letters/numbers only, max 12 characters',
        });
      }
      const dup = await prisma.workspace.findFirst({
        where: { slug: finalSlug, NOT: { id } },
      });
      if (dup) {
        return res.status(409).json({ success: false, message: 'Workspace key already exists' });
      }
    }

    const structureChanging =
      (parentId !== undefined && finalParentId !== existing.parentId) ||
      (key !== undefined && finalSlug !== existing.slug);

    if (structureChanging) {
      const childCount = await prisma.workspace.count({ where: { parentId: id } });
      if (childCount > 0) {
        return res.status(400).json({
          success: false,
          message: 'Cannot change parent or key while this workspace has child workspaces',
        });
      }
    }

    if (parentId !== undefined && finalParentId) {
      if (finalParentId === id) {
        return res.status(400).json({ success: false, message: 'Workspace cannot be its own parent' });
      }
      const parentWsCheck = await prisma.workspace.findUnique({
        where: { id: finalParentId },
        select: { id: true, type: true, parentId: true },
      });
      if (!parentWsCheck) {
        return res.status(404).json({ success: false, message: 'Parent workspace not found' });
      }
      const allowedParents = allowedParentTypesForChild(existing.type);
      if (!allowedParents) {
        return res.status(400).json({
          success: false,
          message: `${existing.type} workspaces cannot have a parent`,
        });
      }
      if (!allowedParents.includes(parentWsCheck.type)) {
        return res.status(400).json({
          success: false,
          message: `${existing.type} parent must be one of: ${allowedParents.join(', ')}`,
        });
      }
      if (finalParentId !== existing.parentId) {
        if (parentWsCheck.type === 'PORTFOLIO') {
          // NG-775-P5.a — orphan link: dual membership (or admin)
          if (existing.parentId !== null) {
            return res.status(400).json({
              success: false,
              message: 'Only orphan workspaces (no parent) can be linked under a portfolio from Child Workspaces',
            });
          }
          if (!(await canLinkOrphanUnderPortfolio(userId, globalRole, finalParentId, id))) {
            return res.status(403).json({
              success: false,
              message:
                'Link requires portfolio owner/manager and ownership or manager role on the orphan (admins exempt)',
            });
          }
        }
        const overlap = await findSchemeTypeKeyOverlap(id, finalParentId);
        if (overlap.length > 0) {
          return res.status(400).json({
            success: false,
            message: `Cannot attach: activity type hierarchy overlaps with parent (${overlap.join(', ')})`,
            overlappingTypeKeys: overlap,
          });
        }
      }
      let walk: string | null = finalParentId;
      while (walk) {
        if (walk === id) {
          return res.status(400).json({ success: false, message: 'Invalid parent: would create a cycle' });
        }
        const parentRow: { parentId: string | null } | null = await prisma.workspace.findUnique({
          where: { id: walk },
          select: { parentId: true },
        });
        walk = parentRow?.parentId ?? null;
      }
    }

    let nextPath = existing.path;
    let nextRootId = existing.rootId;

    if (structureChanging) {
      if (finalParentId) {
        const parentWs = await prisma.workspace.findUnique({ where: { id: finalParentId } });
        if (!parentWs) {
          return res.status(404).json({ success: false, message: 'Parent workspace not found' });
        }
        nextPath = `${parentWs.path}/${finalSlug.toLowerCase()}`;
        nextRootId = parentWs.rootId || parentWs.id;
      } else {
        nextPath = `/${finalSlug.toLowerCase()}`;
        nextRootId = null;
      }
    }

    const updateData: any = {};
    if (name !== undefined) updateData.name = name;
    if (description !== undefined) {
      updateData.description = description?.trim() ? description.trim() : null;
    }
    if (key !== undefined) updateData.slug = finalSlug;
    if (parentId !== undefined) {
      updateData.parentId = finalParentId;
      updateData.path = nextPath;
      updateData.rootId = nextRootId;
    } else if (key !== undefined && finalSlug !== existing.slug) {
      updateData.path = nextPath;
    }

    if (visibility === 'OPEN' || visibility === 'PRIVATE') {
      updateData.visibility = visibility;
    }
    if (lifecycleStatus === 'ACTIVE' || lifecycleStatus === 'ARCHIVED') {
      updateData.lifecycleStatus = lifecycleStatus;
    }

    if (
      Object.keys(updateData).length === 0 &&
      ownerId === undefined &&
      visibility === undefined &&
      lifecycleStatus === undefined
    ) {
      return res.json({
        success: true,
        message: 'No changes',
        workspace: existing,
      });
    }

    const prevLifecycle = existing.lifecycleStatus;
    const slugChanging = key !== undefined && finalSlug !== existing.slug;
    let activityKeysRewritten = 0;
    let workspace = existing;
    try {
      if (Object.keys(updateData).length > 0) {
        workspace = await prisma.$transaction(async (tx) => {
          if(slugChanging || updateData.lifecycleStatus) {
            await tx.$queryRaw`SELECT id FROM "PortalPolicy" WHERE id = 'INSTANCE' FOR UPDATE`;
          const publicKey = finalSlug.toLowerCase();
          const reservation = await tx.portalKeyReservation.findUnique({where:{publicKey}});
          if ((reservation && reservation.workspaceId !== id) ||
            await tx.workspacePortal.findFirst({where:{publicKey,workspaceId:{not:id}},select:{id:true}}))
            throw new ReservedWorkspaceKey();
          }
          const updated = await tx.workspace.update({
            where: { id },
            data: updateData,
          });
          if (updated.lifecycleStatus === 'ARCHIVED' && prevLifecycle === 'ACTIVE') {
            await tx.portalDomain.updateMany({
              where: { portal: { workspaceId: id }, detachedAt: null },
              data: { primary: false, state: 'DISABLED', detachedAt: new Date(), challengeHash: null,
                proofValidUntil: null, routingState: 'PENDING', tlsState: 'PENDING',
                challengeGeneration: { increment: 1 }, revision: { increment: 1 } },
            });
            await tx.workspacePortal.updateMany({
              where: { workspaceId: id, archivedAt: null },
              data: { archivedAt: new Date(), desiredEnabled: false, revision: { increment: 1 } },
            });
          }
          if (slugChanging) {
            activityKeysRewritten = await rewriteActivityKeysForSlugChange(
              tx,
              id,
              existing.slug,
              finalSlug,
            );
            await resyncCounterAfterSlugChange(tx, id, finalSlug);
          }
          return updated;
        });
      }
    } catch (err) {
      if(err instanceof ReservedWorkspaceKey) return res.status(409).json({success:false,message:'Workspace key is reserved'});
      if (err instanceof ActivityKeyAllocationError) {
        return res.status(err.statusCode).json({ success: false, message: err.message });
      }
      throw err;
    }

    if (
      (existing.type === 'DEVELOPMENT' ||
        existing.type === 'OPS' ||
        existing.type === 'SERVICE_DESK' ||
        existing.type === 'DOCUMENTATION' ||
        existing.type === 'BIZ_DEV' ||
        existing.type === 'MARKETING' ||
        existing.type === 'CUSTOM') &&
      parentId !== undefined &&
      finalParentId !== existing.parentId
    ) {
      try {
        await recalcGuestsOnChildReparent(id, existing.parentId, finalParentId, userId);
      } catch (syncErr) {
        console.error('⚠️  Portfolio guest recalc on reparent failed:', syncErr);
      }
    }

    if (updateData.lifecycleStatus && prevLifecycle !== workspace.lifecycleStatus) {
      const action =
        workspace.lifecycleStatus === 'ARCHIVED'
          ? 'WORKSPACE_ARCHIVED'
          : workspace.lifecycleStatus === 'ACTIVE'
            ? 'WORKSPACE_RESTORED'
            : 'WORKSPACE_LIFECYCLE_CHANGED';
      await prisma.auditLog.create({
        data: {
          actorId: userId,
          action,
          targetType: 'WORKSPACE',
          targetId: id,
          data: {
            previousLifecycle: prevLifecycle,
            nextLifecycle: workspace.lifecycleStatus,
            name: existing.name,
            slug: existing.slug,
          },
        },
      });
    }

    if (ownerId !== undefined) {
      await prisma.$transaction(async (tx) => {
        const prevSlot = await tx.workspaceMembership.findFirst({
          where: { workspaceId: id, role: 'MANAGER' },
          orderBy: { createdAt: 'asc' },
          select: { id: true },
        });
        if (prevSlot) {
          await tx.workspaceMembership.delete({ where: { id: prevSlot.id } });
        }
        if (ownerId) {
          await tx.workspaceMembership.upsert({
            where: {
              workspaceId_userId: { workspaceId: id, userId: ownerId },
            },
            create: { workspaceId: id, userId: ownerId, role: 'MANAGER' },
            update: { role: 'MANAGER' },
          });
        }
      });
    }

    res.json({
      success: true,
      message: 'Workspace updated successfully',
      workspace,
      ...(slugChanging ? { activityKeysRewritten } : {}),
    });
  } catch (error) {
    console.error('Update workspace error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// GET purge preview — NG-114 Q114.4 (read-only; same authz as permanent delete)
router.get('/:id/purge-preview', async (req: any, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.userId;
    const globalRole = req.user.globalRole;

    try {
      await assertCanPurgeWorkspace(userId, globalRole, id);
    } catch (err) {
      if (sendAuthzError(res, err)) return;
      throw err;
    }

    const preview = await buildWorkspacePurgePreview(id);
    res.json({ success: true, preview });
  } catch (error) {
    console.error('Purge preview error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// Delete workspace — NG-091 permanent purge (ARCHIVED only; ADMIN + SYSTEM_ADMIN)
router.delete('/:id', async (req: any, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.userId;
    const globalRole = req.user.globalRole;

    try {
      await assertCanPurgeWorkspace(userId, globalRole, id);
    } catch (err) {
      if (sendAuthzError(res, err)) return;
      throw err;
    }

    const ws = await prisma.workspace.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        slug: true,
        lifecycleStatus: true,
      },
    });
    if (!ws) {
      return res.status(404).json({ success: false, message: 'Workspace not found' });
    }
    if (ws.lifecycleStatus !== 'ARCHIVED') {
      return res.status(400).json({
        success: false,
        message: 'Only archived workspaces can be permanently deleted',
      });
    }

    const children = await prisma.workspace.count({
      where: { parentId: id },
    });

    if (children > 0) {
      return res.status(400).json({
        success: false,
        message: 'Cannot delete workspace with child workspaces',
      });
    }

    const steps = await executeWorkspacePurge(id, userId, {
      name: ws.name,
      slug: ws.slug,
      lifecycleStatus: ws.lifecycleStatus,
    });

    res.json({
      success: true,
      message: 'Workspace permanently deleted',
      steps,
    });
  } catch (error) {
    console.error('Delete workspace error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// Get available screen schemes for workspace
router.get('/:id/screen-schemes', async (req: any, res) => {
  try {
    const { id } = req.params;

    const workspace = await prisma.workspace.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!workspace) {
      return res.status(404).json({ error: 'Workspace not found' });
    }

    try {
      await assertWorkspaceReadable(req.user.userId, req.user.globalRole, id);
    } catch (err) {
      if (sendAuthzError(res, err)) return;
      throw err;
    }

    const screenSchemes = await prisma.screenScheme.findMany({
      select: {
        id: true,
        name: true,
        description: true,
        activityTypeSchemeId: true,
        fieldSchemeId: true,
        activityTypeScheme: {
          select: {
            id: true,
            name: true,
          },
        },
        fieldScheme: {
          select: {
            id: true,
            name: true,
          },
        },
      },
      orderBy: { name: 'asc' },
    });

    res.json(screenSchemes);
  } catch (error) {
    console.error('Get screen schemes error:', error);
    res.status(500).json({ error: 'Failed to fetch screen schemes' });
  }
});

// Get workspace schemes configuration (current schemes with details)
router.get('/:id/schemes', async (req: any, res) => {
  try {
    const { id } = req.params;

    const workspace = await prisma.workspace.findUnique({
      where: { id },
      include: {
        screenScheme: {
          include: {
            activityTypeScheme: {
              include: {
                levels: {
                  include: {
                    assignments: {
                      include: {
                        type: {
                          select: {
                            id: true,
                            key: true,
                            name: true,
                            icon: true,
                            color: true,
                          },
                        },
                      },
                      orderBy: { orderIndex: 'asc' },
                    },
                  },
                  orderBy: { level: 'asc' },
                },
              },
            },
            fieldScheme: {
              include: {
                fields: {
                  include: {
                    field: {
                      select: {
                        id: true,
                        key: true,
                        name: true,
                        type: true,
                        isSystem: true,
                      },
                    },
                  },
                  orderBy: { orderIndex: 'asc' },
                },
              },
            },
            assignments: {
              include: {
                activityType: {
                  select: {
                    id: true,
                    key: true,
                    name: true,
                    icon: true,
                    color: true,
                  },
                },
                screen: {
                  select: {
                    id: true,
                    name: true,
                    screenType: true,
                  },
                },
              },
            },
          },
        },
        activityFlowSchema: {
          include: {
            activityTypeScheme: {
              select: {
                id: true,
                name: true,
              },
            },
            assignments: {
              include: {
                activityType: {
                  select: {
                    id: true,
                    key: true,
                    name: true,
                    icon: true,
                    color: true,
                  },
                },
                flow: {
                  select: {
                    id: true,
                    name: true,
                    latestPublishedVersionNumber: true,
                    currentDraftVersionId: true,
                  },
                },
              },
            },
          },
        },
        _count: {
          select: {
            activities: true,
          },
        },
      },
    });

    if (!workspace) {
      return res.status(404).json({ error: 'Workspace not found' });
    }

    try {
      await assertWorkspaceReadable(req.user.userId, req.user.globalRole, id);
    } catch (err) {
      if (sendAuthzError(res, err)) return;
      throw err;
    }

    const actor = {
      userId: req.user.userId as string,
      globalRole: req.user.globalRole as string | undefined,
    };

    const fieldSchemeBase = workspace.screenScheme?.fieldScheme ?? null;
    const fieldScheme = fieldSchemeBase
      ? {
          ...fieldSchemeBase,
          ...(await getConfigEditCapability({
            kind: 'FIELD_SCHEME',
            id: fieldSchemeBase.id,
            workspaceId: id,
            actor,
          })),
        }
      : null;

    const activityTypeSchemeBase = workspace.screenScheme?.activityTypeScheme ?? null;
    const activityTypeScheme = activityTypeSchemeBase
      ? {
          ...activityTypeSchemeBase,
          ...(await getConfigEditCapability({
            kind: 'ACTIVITY_TYPE_SCHEME',
            id: activityTypeSchemeBase.id,
            workspaceId: id,
            actor,
          })),
        }
      : null;

    const activityFlowSchemaBase = workspace.activityFlowSchema ?? null;
    const activityFlowSchema = activityFlowSchemaBase
      ? {
          ...activityFlowSchemaBase,
          ...(await getConfigEditCapability({
            kind: 'ACTIVITY_FLOW_SCHEMA',
            id: activityFlowSchemaBase.id,
            workspaceId: id,
            actor,
          })),
        }
      : null;

    const screenSchemeCapability = workspace.screenScheme
      ? await getConfigEditCapability({
          kind: 'SCREEN_SCHEME',
          id: workspace.screenScheme.id,
          workspaceId: id,
          actor,
        })
      : null;

    const screenScheme = workspace.screenScheme
      ? {
          ...workspace.screenScheme,
          ...screenSchemeCapability,
          fieldScheme,
          activityTypeScheme,
          assignments: await Promise.all(
            workspace.screenScheme.assignments.map(async (assignment) => ({
              ...assignment,
              screen: {
                ...assignment.screen,
                ...(await getConfigEditCapability({
                  kind: 'SCREEN',
                  id: assignment.screen.id,
                  workspaceId: id,
                  actor,
                })),
              },
            })),
          ),
        }
      : null;

    res.json({
      screenScheme,
      activityTypeScheme,
      fieldScheme,
      activityFlowSchema,
      hasActivities: workspace._count.activities > 0,
    });
  } catch (error) {
    console.error('Get workspace schemes error:', error);
    res.status(500).json({ error: 'Failed to fetch workspace schemes' });
  }
});

// Update workspace schemes configuration
router.put('/:id/schemes', async (req: any, res) => {
  try {
    const { id } = req.params;
    const { screenSchemeId, activityFlowSchemaId, activityTypeSchemeId, fieldSchemeId } = req.body;

    try {
      await assertCan(req.user.userId, req.user.globalRole, id, 'CONFIGURE_WORKSPACE', {
        directResource: true,
      });
    } catch (err) {
      if (sendAuthzError(res, err)) return;
      throw err;
    }

    console.log('PUT /api/workspaces/:id/schemes - Request body:', req.body);
    
    if (!screenSchemeId) {
      console.error('screenSchemeId is missing in request body');
      return res.status(400).json({ error: 'screenSchemeId is required' });
    }

    // Check if workspace has activities
    const activityCount = await prisma.activity.count({
      where: { workspaceId: id },
    });

    if (activityCount > 0) {
      return res.status(400).json({ 
        error: 'Cannot change schemes for workspace with existing activities. Coming soon.' 
      });
    }

    // Fetch the selected screen scheme to get its activityTypeSchemeId
    const screenScheme = await prisma.screenScheme.findUnique({
      where: { id: screenSchemeId },
      select: { 
        id: true,
        activityTypeSchemeId: true,
      },
    });

    if (!screenScheme) {
      return res.status(404).json({ error: 'Screen scheme not found' });
    }

    // If activityFlowSchemaId provided, validate it
    if (activityFlowSchemaId) {
      const flowSchema = await prisma.activityFlowSchema.findUnique({
        where: { id: activityFlowSchemaId },
        select: { id: true },
      });

      if (!flowSchema) {
        return res.status(404).json({ error: 'Activity flow schema not found' });
      }
    }

    // Update workspace with new schemes
    const workspace = await prisma.workspace.update({
      where: { id },
      data: {
        screenSchemeId,
        activityTypeSchemeId: screenScheme.activityTypeSchemeId,
        activityFlowSchemaId: activityFlowSchemaId || null,
      },
      include: {
        screenScheme: {
          select: {
            id: true,
            name: true,
          },
        },
        activityTypeScheme: {
          select: {
            id: true,
            name: true,
          },
        },
        activityFlowSchema: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    });

    res.json({
      success: true,
      workspace,
    });
  } catch (error) {
    console.error('Update workspace schemes error:', error);
    res.status(500).json({ error: 'Failed to update workspace schemes' });
  }
});

export default router;
