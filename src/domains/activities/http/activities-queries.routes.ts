import { activityDetailPath, workspaceScreenPath } from '../../../platform/routing/canonical-path.js';
import { clockProjection } from '../../../shared/utils/service-time.js';
import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { SprintServiceError } from '../../boards/shared/sprints.service.js';
import { authenticateToken, requireActivityPermission } from '../../../platform/auth/auth-middleware.js';
import { isAdmin, isSystemAdmin } from '../../../domains/access-control/policies/index.js';
import { assertCan, assertWorkspaceReadable, can } from '../../../platform/authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import { getActivityHistory, getActivityStatusHistory } from '../services/activity-history.service.js';
import { enrichActivityGraphUsers } from '../../identity/user-avatar-enrichment.service.js';
import { mapSchemeOptionsForActivityFields } from '../../priorities/priority-scheme.service.js';
import { getActivitySprintFieldContext } from '../services/activity-sprint-field.service.js';
import { buildTypeChangePreview } from '../services/activity-type-change.service.js';
import { activityTextQWhereForWorkspace } from '../../search/services/activity-fts-engine.service.js';
import { isEligibleDeskUser } from '../../portals/core/desk-staff.js';
import {
  isCatalogueMultiKey,
  projectCatalogueMultiSelectValue,
  projectCustomMultiSelectValue,
} from '../core/multi-select-value.js';

const router = Router();

// GET /api/activities/:id/history - Paginated activity history feed
// IMPORTANT: This route MUST be defined before /:identifier route
router.get('/:id/history', authenticateToken, requireActivityPermission('VIEW_ACTIVITIES'), async (req, res) => {
  try {
    const { id } = req.params;
    const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : undefined;
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 20;

    const activity = await prisma.activity.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!activity) {
      return res.status(404).json({ error: 'Activity not found' });
    }

    const history = await getActivityHistory({
      activityId: id,
      cursor,
      limit: Number.isFinite(limit) ? limit : 20,
    });

    res.json(history);
  } catch (error: any) {
    console.error('Get activity history error:', error);
    res.status(500).json({ error: 'Failed to fetch activity history' });
  }
});

// GET /api/activities/:id/status-history - Derived status timeline
// IMPORTANT: This route MUST be defined before /:identifier route
router.get('/:id/status-history', authenticateToken, requireActivityPermission('VIEW_ACTIVITIES'), async (req, res) => {
  try {
    const { id } = req.params;

    const activity = await prisma.activity.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!activity) {
      return res.status(404).json({ error: 'Activity not found' });
    }

    const statusHistory = await getActivityStatusHistory(id);

    res.json({ items: statusHistory });
  } catch (error: any) {
    console.error('Get activity status history error:', error);
    res.status(500).json({ error: 'Failed to fetch activity status history' });
  }
});

// GET /api/activities/:id/child-type-options — allowed child activity types (NG-402-P1)
router.get('/:id/child-type-options', authenticateToken, requireActivityPermission('VIEW_ACTIVITIES'), async (req, res) => {
  try {
    const { id } = req.params;
    const parent = await prisma.activity.findUnique({
      where: { id },
      select: {
        id: true,
        activityTypeId: true,
        workspace: { select: { activityTypeSchemeId: true } },
      },
    });
    if (!parent) return res.status(404).json({ error: 'Activity not found' });
    if (!parent.workspace.activityTypeSchemeId) {
      return res.status(400).json({ error: 'Workspace has no activity type scheme configured' });
    }

    const parentAssignment = await prisma.activityTypeSchemeAssignment.findFirst({
      where: {
        typeId: parent.activityTypeId,
        schemeLevel: { schemeId: parent.workspace.activityTypeSchemeId },
      },
      include: { schemeLevel: true },
    });
    if (!parentAssignment) {
      return res.status(400).json({ error: 'Parent activity type not available in this workspace scheme' });
    }

    const childLevel = parentAssignment.schemeLevel.level - 1;
    if (childLevel < 0) {
      return res.json({ items: [], defaultTypeId: null });
    }

    const assignments = await prisma.activityTypeSchemeAssignment.findMany({
      where: {
        schemeLevel: {
          schemeId: parent.workspace.activityTypeSchemeId,
          level: childLevel,
        },
      },
      orderBy: { orderIndex: 'asc' },
      include: {
        type: { select: { id: true, key: true, name: true, icon: true, color: true } },
      },
    });

    const items = assignments.map((a) => ({
      id: a.type.id,
      key: a.type.key,
      name: a.type.name,
      icon: a.type.icon,
      color: a.type.color,
    }));
    return res.json({
      items,
      defaultTypeId: items[0]?.id ?? null,
    });
  } catch (error) {
    console.error('Get child type options error:', error);
    res.status(500).json({ error: 'Failed to fetch child type options' });
  }
});

// GET /api/activities/:id/valid-transitions - Get valid next statuses from current status (based on workflow)
// IMPORTANT: This route MUST be defined before /:identifier route
router.get('/:id/valid-transitions', authenticateToken, requireActivityPermission('VIEW_ACTIVITIES'), async (req, res) => {
  try {
    const { id } = req.params;

    const activity = await prisma.activity.findUnique({
      where: { id },
      include: {
        workspace: {
          include: {
            activityFlowSchema: {
              include: {
                assignments: {
                  include: {
                    flow: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!activity) {
      return res.status(404).json({ error: 'Activity not found' });
    }

    if (!activity.workspace.activityFlowSchema) {
      return res.json({ validStatuses: [], explicitTransitionCount: 0 });
    }

    // Find assignment for this activity type
    const assignment = activity.workspace.activityFlowSchema.assignments.find(
      a => a.activityTypeId === activity.activityTypeId
    );

    if (!assignment || !assignment.flow.latestPublishedVersionId) {
      return res.json({ validStatuses: [], explicitTransitionCount: 0 });
    }

    // Get latest published version
    const flowVersion = await prisma.activityFlowVersion.findUnique({
      where: { id: assignment.flow.latestPublishedVersionId },
      include: {
        nodes: {
          include: {
            status: true,
          },
        },
        transitions: {
          include: {
            fromNode: {
              include: {
                status: true,
              },
            },
            toNode: {
              include: {
                status: true,
              },
            },
          },
        },
      },
    });

    if (!flowVersion) {
      return res.json({ validStatuses: [], explicitTransitionCount: 0 });
    }

    // Find current status node
    const currentStatusNode = flowVersion.nodes.find(
      node => node.statusId === activity.currentStatusId
    );

    if (!currentStatusNode) {
      return res.json({ validStatuses: [], explicitTransitionCount: 0 });
    }

    // Get all transitions from current node
    const transitions = flowVersion.transitions.filter(
      t => t.fromNodeId === currentStatusNode.id
    );

    // Explicit targets (drawn edges) vs global-entry targets (NG-098) — ordered for UI: explicit α, then global-only α.
    const explicitStatusIds = new Set<string>();
    for (const transition of transitions) {
      if (transition.toNode.statusId) {
        explicitStatusIds.add(transition.toNode.statusId);
      }
    }
    const globalStatusIds = new Set<string>();
    for (const node of flowVersion.nodes) {
      if (
        node.isGlobalEntry &&
        node.statusId &&
        node.statusId !== activity.currentStatusId
      ) {
        globalStatusIds.add(node.statusId);
      }
    }

    const unionIds = new Set<string>([...explicitStatusIds, ...globalStatusIds]);
    if (unionIds.size === 0) {
      return res.json({ validStatuses: [], explicitTransitionCount: 0 });
    }

    const statuses = await prisma.activityStatus.findMany({
      where: { id: { in: Array.from(unionIds) } },
    });
    const byId = new Map(statuses.map(s => [s.id, s]));
    const sortByName = (a: (typeof statuses)[0], b: (typeof statuses)[0]) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });

    const explicitOrdered = [...explicitStatusIds]
      .map(id => byId.get(id))
      .filter((s): s is NonNullable<typeof s> => Boolean(s))
      .sort(sortByName);

    const globalOnlyOrdered = [...globalStatusIds]
      .filter(id => !explicitStatusIds.has(id))
      .map(id => byId.get(id))
      .filter((s): s is NonNullable<typeof s> => Boolean(s))
      .sort(sortByName);

    const validStatuses = [...explicitOrdered, ...globalOnlyOrdered];

    res.json({
      validStatuses,
      explicitTransitionCount: explicitOrdered.length,
    });
  } catch (error: any) {
    console.error('Get valid transitions error:', error);
    res.status(500).json({ error: 'Failed to fetch valid transitions' });
  }
});

// GET /api/activities/:id/type-change-preview — NG-401 flow/status pick before type change
router.get('/:id/type-change-preview', authenticateToken, requireActivityPermission('VIEW_ACTIVITIES'), async (req, res) => {
  try {
    const { id } = req.params;
    const targetActivityTypeId =
      typeof req.query.targetActivityTypeId === 'string' ? req.query.targetActivityTypeId : '';
    if (!targetActivityTypeId) {
      return res.status(400).json({ error: 'targetActivityTypeId query parameter is required' });
    }

    const preview = await buildTypeChangePreview(id, targetActivityTypeId);
    if ('error' in preview && 'status' in preview) {
      return res.status(preview.status).json({ error: preview.error });
    }
    res.json(preview);
  } catch (error) {
    console.error('Type change preview error:', error);
    res.status(500).json({ error: 'Failed to build type change preview' });
  }
});

// GET /api/activities/:id/link-child-candidates — same-WS eligible + Portfolio leaf bridge (NG-779-P7.1)
// IMPORTANT: This route MUST be defined before /:identifier route
router.get(
  '/:id/link-child-candidates',
  authenticateToken,
  requireActivityPermission('VIEW_ACTIVITIES'),
  async (req, res) => {
    try {
      const { id } = req.params;
      const top = typeof req.query.top === 'string' ? Number(req.query.top) : 5;
      const q = typeof req.query.q === 'string' ? req.query.q : '';
      const actorId = (req as any).user.userId as string;
      const globalRole = (req as any).user.globalRole as string | undefined;

      const {
        listLinkChildCandidates,
        resolveLinkChildParent,
      } = await import('../services/link-subworkspace-children.service.js');
      const { CrossWorkspaceParentError } = await import(
        '../services/cross-workspace-parent.validation.js'
      );

      let parentWorkspaceId: string;
      try {
        ({ workspaceId: parentWorkspaceId } = await resolveLinkChildParent(id));
      } catch (err: unknown) {
        if (err instanceof CrossWorkspaceParentError || (err as any)?.name === 'CrossWorkspaceParentError') {
          const e = err as { statusCode?: number; message: string };
          return res.status(e.statusCode ?? 400).json({ error: e.message });
        }
        throw err;
      }

      try {
        await assertCan(actorId, globalRole, parentWorkspaceId, 'EDIT_ACTIVITIES', {
          directResource: true,
        });
      } catch (e) {
        if (e instanceof WorkspaceAuthzError) {
          return res.status(e.statusCode).json({ error: e.message });
        }
        throw e;
      }

      const items = await listLinkChildCandidates({ parentActivityId: id, top, q });
      return res.json({
        items: items.map((r) => ({
          ...r,
          updatedAt: r.updatedAt.toISOString(),
        })),
      });
    } catch (error) {
      console.error('Get link-child candidates error:', error);
      return res.status(500).json({ error: 'Failed to fetch link-child candidates' });
    }
  }
);

// GET /api/activities/:id/parent-candidates - get allowed parent candidates (one level above) within workspace
// IMPORTANT: This route MUST be defined before /:identifier route
router.get('/:id/parent-candidates', authenticateToken, requireActivityPermission('VIEW_ACTIVITIES'), async (req, res) => {
  try {
    const { id } = req.params;
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 8;
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';

    const actorId = (req as any).user.userId as string;

    const activity = await prisma.activity.findUnique({
      where: { id },
      select: {
        id: true,
        workspaceId: true,
        activityTypeId: true,
        workspace: { select: { activityTypeSchemeId: true } },
      },
    });
    if (!activity) return res.status(404).json({ error: 'Activity not found' });
    if (!activity.workspace.activityTypeSchemeId) {
      return res.status(400).json({ error: 'Workspace has no activity type scheme configured' });
    }

    const assignments = await prisma.activityTypeSchemeAssignment.findMany({
      where: { schemeLevel: { schemeId: activity.workspace.activityTypeSchemeId } },
      include: { schemeLevel: true },
    });
    const typeIdToLevel = new Map<string, number>();
    assignments.forEach((a) => typeIdToLevel.set(a.typeId, a.schemeLevel.level));
    const childLevel = typeIdToLevel.get(activity.activityTypeId);
    if (childLevel == null) {
      return res.status(400).json({ error: 'Unable to resolve activity type level for this workspace scheme' });
    }
    const parentLevel = childLevel + 1;
    const allowedParentTypeIds = assignments.filter((a) => a.schemeLevel.level === parentLevel).map((a) => a.typeId);

    const take = Number.isFinite(limit) ? Math.max(1, Math.min(20, limit)) : 8;

    if (allowedParentTypeIds.length === 0) {
      const { loadSchemeLevelProfile, resolvePortfolioBridgeLevels } = await import(
        '../services/cross-workspace-parent.validation.js'
      );
      const childProfile = await loadSchemeLevelProfile(activity.workspace.activityTypeSchemeId);
      if (childProfile && childLevel === childProfile.maxLevel) {
        const bridge = await resolvePortfolioBridgeLevels(activity.workspaceId);
        if (bridge) {
          const portfolioWs = await prisma.workspace.findUnique({
            where: { id: bridge.portfolioId },
            select: { activityTypeSchemeId: true },
          });
          const portfolioProfile = await loadSchemeLevelProfile(portfolioWs?.activityTypeSchemeId ?? null);
          if (portfolioProfile) {
            const portfolioTypeRows = await prisma.activityTypeSchemeAssignment.findMany({
              where: {
                schemeLevel: { schemeId: portfolioProfile.schemeId, level: portfolioProfile.minLevel },
              },
              select: { typeId: true },
            });
            const crossTypeIds = portfolioTypeRows.map((t) => t.typeId);
            if (crossTypeIds.length) {
              const crossText = await activityTextQWhereForWorkspace(bridge.portfolioId, q);
              const crossItems = await prisma.activity.findMany({
                where: {
                  workspaceId: bridge.portfolioId,
                  activityTypeId: { in: crossTypeIds },
                  ...(crossText || {}),
                },
                select: {
                  id: true,
                  key: true,
                  summary: true,
                  updatedAt: true,
                  activityType: { select: { key: true, name: true, icon: true, color: true } },
                },
                orderBy: { updatedAt: 'desc' },
                take,
              });
              return res.json({
                items: crossItems.map((r) => ({ ...r, crossWorkspaceParent: true })),
              });
            }
          }
        }
      }
      return res.json({ items: [] });
    }

    const textFilter = await activityTextQWhereForWorkspace(activity.workspaceId, q);
    const baseWhere: any = {
      workspaceId: activity.workspaceId,
      activityTypeId: { in: allowedParentTypeIds },
      ...(textFilter || {}),
    };

    const relevant = await prisma.activity.findMany({
      where: {
        ...baseWhere,
        OR: [{ creatorId: actorId }, { assigneeId: actorId }],
      },
      select: {
        id: true,
        key: true,
        summary: true,
        updatedAt: true,
        activityType: { select: { key: true, name: true, icon: true, color: true } },
      },
      orderBy: { updatedAt: 'desc' },
      take: Number.isFinite(limit) ? Math.max(1, Math.min(20, limit)) : 8,
    });

    const remaining = (Number.isFinite(limit) ? Math.max(1, Math.min(20, limit)) : 8) - relevant.length;
    const filler =
      remaining > 0
        ? await prisma.activity.findMany({
            where: { ...baseWhere, id: { notIn: relevant.map((r) => r.id) } },
            select: {
              id: true,
              key: true,
              summary: true,
              updatedAt: true,
              activityType: { select: { key: true, name: true, icon: true, color: true } },
            },
            orderBy: { createdAt: 'desc' },
            take: remaining,
          })
        : [];

    return res.json({ items: [...relevant, ...filler] });
  } catch (error) {
    console.error('Get parent candidates error:', error);
    return res.status(500).json({ error: 'Failed to fetch parent candidates' });
  }
});

// GET /api/activities/:identifier - Get full activity details
router.get('/:identifier', authenticateToken, async (req, res) => {
  try {
    const { identifier } = req.params;

    // Try to find by ID first, then by key (like Jira)
    let activity = await prisma.activity.findUnique({
      where: { id: identifier },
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
        currentStatus: {
          select: {
            id: true,
            key: true,
            name: true,
            color: true,
            category: true,
          },
        },
        reporter: {
          select: {
            id: true,
            email: true,
            fullName: true,
          },
        },
        assignee: {
          select: {
            id: true,
            email: true,
            fullName: true,
          },
        },
        creator: {
          select: {
            id: true,
            email: true,
            fullName: true,
          },
        },
        workspace: {
          select: {
            id: true,
            slug: true,
            type: true,
            activityFlowSchemaId: true,
            screenSchemeId: true,
            activityTypeSchemeId: true,
          },
        },
        priorityOption: {
          select: { id: true, key: true, name: true, color: true, weight: true },
        },
        fieldValues: {
          include: {
            field: {
              select: {
                id: true,
                name: true,
                key: true,
                type: true,
                isSystem: true,
              },
            },
            multiOptions: {
              orderBy: { orderIndex: 'asc' },
              select: {
                optionId: true,
              },
            },
            multiUsers: {
              select: {
                userId: true,
              },
            },
          },
        },
        parent: {
          select: {
            id: true,
            key: true,
            summary: true,
            parentId: true,
            activityType: { select: { key: true, name: true, icon: true, color: true } },
          },
        },
        children: {
          // NGDEV-406 / NGB-105: default child list excludes archived
          where: { archivedAt: null },
          select: {
            id: true,
            key: true,
            summary: true,
            workspace: { select: { slug: true } },
            workspaceId: true,
            updatedAt: true,
            spentDirectMinutes: true,
            spentChildrenMinutes: true,
            activityType: { select: { id: true, key: true, name: true, icon: true, color: true } },
            assignee: { select: { id: true, email: true, fullName: true } },
            reporter: { select: { id: true, email: true, fullName: true } },
            currentStatus: { select: { id: true, key: true, name: true, color: true, category: true } },
            priorityOption: { select: { id: true, key: true, name: true, color: true, weight: true } },
            workSessions: {
              where: { endedAt: null },
              select: { startedAt: true },
              take: 1,
              orderBy: { startedAt: 'desc' },
            },
          },
          orderBy: [{ rank: 'asc' }, { createdAt: 'desc' }],
        },
      },
    });

    // If not found by ID, try by key (like Jira)
    if (!activity) {
      activity = await prisma.activity.findUnique({
        where: { key: identifier },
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
          currentStatus: {
            select: {
              id: true,
              key: true,
              name: true,
              color: true,
              category: true,
            },
          },
          reporter: {
            select: {
              id: true,
              email: true,
              fullName: true,
            },
          },
          assignee: {
            select: {
              id: true,
              email: true,
              fullName: true,
            },
          },
          creator: {
            select: {
              id: true,
              email: true,
              fullName: true,
            },
          },
          workspace: {
            select: {
              id: true,
              slug: true,
              type: true,
              activityFlowSchemaId: true,
              screenSchemeId: true,
              activityTypeSchemeId: true,
            },
          },
          priorityOption: {
            select: { id: true, key: true, name: true, color: true, weight: true },
          },
          fieldValues: {
            include: {
              field: {
                select: {
                  id: true,
                  name: true,
                  key: true,
                  type: true,
                  isSystem: true,
                },
              },
              multiOptions: {
                orderBy: { orderIndex: 'asc' },
                select: {
                  optionId: true,
                },
              },
              multiUsers: {
                select: {
                  userId: true,
                },
              },
            },
          },
          parent: {
            select: {
              id: true,
              key: true,
              summary: true,
              parentId: true,
              activityType: { select: { key: true, name: true, icon: true, color: true } },
            },
          },
          children: {
            // NGDEV-406 / NGB-105: default child list excludes archived
            where: { archivedAt: null },
            select: {
              id: true,
              key: true,
              summary: true,
              workspace: { select: { slug: true } },
              workspaceId: true,
              updatedAt: true,
              spentDirectMinutes: true,
              spentChildrenMinutes: true,
              activityType: { select: { id: true, key: true, name: true, icon: true, color: true } },
              assignee: { select: { id: true, email: true, fullName: true } },
              reporter: { select: { id: true, email: true, fullName: true } },
              currentStatus: { select: { id: true, key: true, name: true, color: true, category: true } },
              priorityOption: { select: { id: true, key: true, name: true, color: true, weight: true } },
              workSessions: {
                where: { endedAt: null },
                select: { startedAt: true },
                take: 1,
                orderBy: { startedAt: 'desc' },
              },
            },
            orderBy: [{ rank: 'asc' }, { createdAt: 'desc' }],
          },
        },
      });
    }

    if (!activity) {
      return res.status(404).json({ error: 'Activity not found' });
    }

    const actorId = (req as any).user.userId as string;
    const globalRole = (req as any).user.globalRole as string | undefined;
    const workspaceId = activity.workspace.id;

    try {
      await assertWorkspaceReadable(actorId, globalRole, workspaceId);
    } catch (e: unknown) {
      if (e instanceof WorkspaceAuthzError) {
        return res.status(e.statusCode).json({ success: false, message: e.message });
      }
      throw e;
    }

    if (!isSystemAdmin(globalRole) && !isAdmin(globalRole)) {
      const allowed = await can(actorId, globalRole, workspaceId, 'VIEW_ACTIVITIES');
      if (!allowed) {
        return res.status(403).json({ success: false, message: 'Access denied' });
      }
    }

    if ((activity as { archivedAt?: Date | null }).archivedAt) {
      const canViewArchive =
        isSystemAdmin(globalRole) ||
        isAdmin(globalRole) ||
        (await can(actorId, globalRole, workspaceId, 'VIEW_ARCHIVE'));
      if (!canViewArchive) {
        return res.json({
          restricted: true,
          archived: true,
          key: activity.key,
          workspaceId: activity.workspace.id,
        });
      }
    }

    // Get flow information if workspace has a flow schema
    let flow = null;
    if (activity.workspace.activityFlowSchemaId) {
      const flowSchema = await prisma.activityFlowSchema.findUnique({
        where: { id: activity.workspace.activityFlowSchemaId },
        include: {
          assignments: {
            where: {
              activityTypeId: activity.activityTypeId,
            },
            include: {
              flow: {
                include: {
                  versions: {
                    where: { versionNumber: { not: 0 } },
                    orderBy: { versionNumber: 'desc' },
                    take: 1,
                    include: {
                      nodes: {
                        include: {
                          status: {
                            select: { id: true, name: true, color: true },
                          },
                        },
                      },
                      transitions: true,
                    },
                  },
                },
              },
            },
          },
        },
      });

      if (flowSchema?.assignments && flowSchema.assignments.length > 0) {
        const assignment = flowSchema.assignments[0];
        const version = assignment.flow.versions[0];
        if (version) {
          flow = {
            id: assignment.flow.id,
            name: assignment.flow.name,
            currentVersion: version.versionNumber,
            nodes: version.nodes,
            transitions: version.transitions,
          };
        }
      }
    }

    // Get screen fields for this activity type
    let screenFields: any[] = [];
    if (activity.workspace.screenSchemeId) {
      const screenScheme = await prisma.screenScheme.findUnique({
        where: { id: activity.workspace.screenSchemeId },
        include: {
          assignments: {
            where: {
              activityTypeId: activity.activityTypeId,
            },
            include: {
              screen: {
                include: {
                  fields: {
                    include: {
                      field: {
                        include: {
                          options: {
                            select: {
                              id: true,
                              label: true,
                              color: true,
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      });

      if (screenScheme?.assignments && screenScheme.assignments.length > 0) {
        const assignment = screenScheme.assignments[0];
        screenFields = assignment.screen.fields.map((sf: any) => ({
          fieldId: sf.field.id,
          fieldName: sf.field.name,
          fieldKey: sf.field.key,
          fieldType: sf.field.type,
          isSystem: sf.field.isSystem,
          isEditable: sf.field.isEditable,
          required: sf.required,
          settings: sf.field.settings,
          options: sf.field.options || [],
          uiHint: sf.field.uiHint,
        }));
      }
    }

    // Transform field values to include field details and merge with screen fields
    const existingFieldValues = new Map();
    activity.fieldValues.forEach((fv: any) => {
      let value: any = null;
      
      if (fv.multiOptions && fv.multiOptions.length > 0) {
        value = fv.multiOptions.map((ov: any) => ov.optionId);
      }
      else if (fv.multiUsers && fv.multiUsers.length > 0) {
        value = fv.multiUsers.map((uv: any) => uv.userId);
      }
      else if (isCatalogueMultiKey(fv.field?.key)) {
        value = projectCatalogueMultiSelectValue(fv.stringValue);
      }
      else if (fv.field?.type === 'MULTI_SELECT') {
        value = projectCustomMultiSelectValue({
          multiOptionIds: [],
          stringValue: fv.stringValue,
        });
      }
      else {
        value = fv.stringValue || fv.textValue || fv.numberValue || fv.boolValue || fv.dateValue || fv.dateTimeValue || fv.urlValue || fv.optionId || fv.userId || null;
      }
      
      existingFieldValues.set(fv.field.id, value);
    });

    const prioritySchemeOptions = await mapSchemeOptionsForActivityFields(workspaceId);

    const hasServiceRequest = await prisma.serviceRequest.findUnique({
      where: { activityId: activity.id },
      select: { publicRef: true },
    });
    const projectClock = clockProjection();
    const slaClockByField = new Map<string, ReturnType<typeof projectClock> & {
      number: number; goal: string; fieldKey: string; fieldName: string;
    }>();
    if (hasServiceRequest && await isEligibleDeskUser(actorId, workspaceId, 'VIEW_ACTIVITIES')) {
      const clocks = await prisma.portalSlaCycle.findMany({
        where: { requestRef: hasServiceRequest.publicRef },
        include: { policy: { include: { field: { select: { id: true, key: true, name: true } } } } },
        orderBy: [{ number: 'desc' }],
      });
      for (const clock of clocks) {
        if (slaClockByField.has(clock.policy.fieldId)) continue;
        const value = {
          ...projectClock(clock),
          number: clock.number,
          goal: clock.goal,
          fieldKey: clock.policy.field.key,
          fieldName: clock.policy.field.name,
        };
        slaClockByField.set(clock.policy.fieldId, value);
        existingFieldValues.set(clock.policy.fieldId, value);
      }
    }
    const fields = screenFields.map((field) => {
      const isPriority = field.fieldKey === 'PRIORITY' || field.fieldType === 'PRIORITY';
      let value = existingFieldValues.get(field.fieldId) || null;
      if (isPriority) {
        value = (activity as any).priorityOptionId ?? value;
      }
      if (field.fieldType === 'MULTI_SELECT' && !isCatalogueMultiKey(field.fieldKey)) {
        const stored = activity.fieldValues.find((fv: any) => fv.field.id === field.fieldId);
        value = projectCustomMultiSelectValue({
          multiOptionIds: Array.isArray(value) ? value.map(String) : [],
          stringValue: stored?.stringValue ?? (typeof value === 'string' ? value : null),
          options: field.options || [],
        });
      }
      return {
        fieldId: field.fieldId,
        fieldName: field.fieldName,
        fieldKey: field.fieldKey,
        value,
        isEditable: field.isEditable !== undefined ? Boolean(field.isEditable) : !field.isSystem,
        isSystem: field.isSystem,
        fieldType: isPriority ? 'PRIORITY' : field.fieldType,
        required: field.required,
        options: isPriority ? prioritySchemeOptions : field.options,
        settings: field.settings,
        uiHint: field.uiHint,
      };
    });
    for (const [fieldId, clock] of slaClockByField) {
      if (fields.some((f) => f.fieldId === fieldId)) continue;
      fields.push({
        fieldId,
        fieldName: clock.fieldName,
        fieldKey: clock.fieldKey,
        value: clock,
        isEditable: false,
        isSystem: true,
        fieldType: 'SLA',
        required: false,
        options: undefined,
        settings: undefined,
        uiHint: undefined,
      });
    }

    const sprintFieldIdx = fields.findIndex(
      (f: any) => f.fieldKey === 'SPRINT' || f.fieldKey === 'Sprint',
    );
    if (sprintFieldIdx >= 0) {
      try {
        const sprintContext = await getActivitySprintFieldContext(activity.id);
        fields[sprintFieldIdx] = {
          ...fields[sprintFieldIdx],
          value: sprintContext,
          isEditable: true,
        };
      } catch (err) {
        if (!(err instanceof SprintServiceError && err.statusCode === 404)) {
          throw err;
        }
      }
    }

    // NG-759-P8 — catalogue fields are editable; legacy FIX_VERSION key treated as VERSION.
    const catalogueKeys = new Set(['PRODUCT', 'SERVICE', 'COMPONENT', 'VERSION', 'FIX_VERSION']);
    for (let i = 0; i < fields.length; i++) {
      let key = fields[i].fieldKey;
      if (key === 'FIX_VERSION') {
        key = 'VERSION';
        fields[i] = {
          ...fields[i],
          fieldKey: 'VERSION',
          fieldName: fields[i].fieldName === 'Fix Version' ? 'Version' : fields[i].fieldName,
        };
      }
      if (catalogueKeys.has(fields[i].fieldKey) || catalogueKeys.has(key)) {
        fields[i] = {
          ...fields[i],
          settings: {
            ...(fields[i].settings || {}),
            workspaceId: activity.workspace.id,
            catalogueField: true,
          },
          isEditable: true,
        };
      }
    }

    // Inject Parent value (from Activity.parent relationship) into the PARENT system field if present on screen.
    const parentFieldIdx = fields.findIndex((f: any) => f.fieldKey === 'PARENT');
    if (parentFieldIdx >= 0) {
      fields[parentFieldIdx] = {
        ...fields[parentFieldIdx],
        value: (activity as any).parent
          ? {
              id: (activity as any).parent.id,
              key: (activity as any).parent.key,
              summary: (activity as any).parent.summary,
              activityType: (activity as any).parent.activityType,
            }
          : null,
        settings: {
          ...(fields[parentFieldIdx].settings || {}),
          activityId: activity.id,
          workspaceId: activity.workspace.id,
        },
      };
    }

    // Build parent chain for breadcrumb display (up to grandparent).
    let parentChain: any[] = [];
    if ((activity as any).parentId) {
      const parent = (activity as any).parent;
      if (parent) {
        let grandParent: any = null;
        if (parent.parentId) {
          grandParent = await prisma.activity.findUnique({
            where: { id: parent.parentId },
            select: { id: true, key: true, summary: true, parentId: true },
          });
        }
        parentChain = [grandParent, parent].filter(Boolean);
      }
    }

    // Determine activity type level (L0..LN) within the workspace's Activity Type Scheme.
    let activityTypeLevel: number | null = null;
    if (activity.workspace.activityTypeSchemeId) {
      const assignment = await prisma.activityTypeSchemeAssignment.findFirst({
        where: {
          typeId: activity.activityTypeId,
          schemeLevel: { schemeId: activity.workspace.activityTypeSchemeId },
        },
        include: { schemeLevel: true },
      });
      activityTypeLevel = assignment?.schemeLevel?.level ?? null;
    }

    await enrichActivityGraphUsers(activity);

    const childrenPayload = ((activity as any).children || []).map((child: any) => {
      const direct = child.spentDirectMinutes || 0;
      const rollup = child.spentChildrenMinutes || 0;
      const openStartedAt = child.workSessions?.[0]?.startedAt ?? null;
      const { workSessions: _ws, workspace, ...rest } = child;
      return {
        ...rest,
        canonicalPath: activityDetailPath(workspace.slug, child.key),
        spentMinutes: direct + rollup,
        spentDirectMinutes: direct,
        spentChildrenMinutes: rollup,
        activeSessionStartedAt: openStartedAt ? new Date(openStartedAt).toISOString() : null,
      };
    });

    let capabilities: {
      canAddChild: boolean;
      canLinkChild: boolean;
      linkChildHasCandidates: boolean;
    } = { canAddChild: false, canLinkChild: false, linkChildHasCandidates: false };
    try {
      const { resolveActivityChildCapabilities } = await import(
        '../services/activity-child-capabilities.service.js'
      );
      capabilities = await resolveActivityChildCapabilities(activity.id);
    } catch (capErr) {
      console.warn('activity child capabilities failed', capErr);
    }

    const serviceRequest = await prisma.serviceRequest.findUnique({where:{activityId:activity.id},select:{publicRef:true,requestType:{select:{portalId:true}},activity:{select:{workspaceId:true}}}});
    const serviceDesk = serviceRequest && await isEligibleDeskUser(actorId, serviceRequest.activity.workspaceId, 'VIEW_ACTIVITIES') ? {
      ref:serviceRequest.publicRef,portalId:serviceRequest.requestType.portalId,
    } : undefined;
    const result = {
      ...(serviceDesk ? {serviceDesk} : {}),
      id: activity.id,
      canonicalPath: activityDetailPath(activity.workspace.slug, activity.key),
      workspacePath: workspaceScreenPath(activity.workspace.slug),
      key: activity.key,
      workspaceId: activity.workspace.id,
      workspace: {
        id: activity.workspace.id,
        type: (activity.workspace as { type?: string }).type ?? null,
      },
      summary: activity.summary,
      description: activity.description,
      parentId: (activity as any).parentId || null,
      parentChain,
      children: childrenPayload,
      activityTypeLevel,
      capabilities,
      activityType: activity.activityType,
      currentStatus: activity.currentStatus,
      flow,
      fields,
      reporter: activity.reporter,
      assignee: activity.assignee,
      creator: activity.creator,
      startDate: activity.startDate,
      dueDate: activity.dueDate,
      completedAt: activity.completedAt,
      tags: activity.tags,
      priorityOptionId: (activity as any).priorityOptionId ?? null,
      priorityOption: (activity as any).priorityOption ?? null,
      createdAt: activity.createdAt,
      updatedAt: activity.updatedAt,
      archivedAt: (activity as any).archivedAt ?? null,
      archivedByUserId: (activity as any).archivedByUserId ?? null,
    };

    res.json(result);
  } catch (error: any) {
    console.error('Get activity error:', error);
    res.status(500).json({ error: 'Failed to fetch activity details' });
  }
});

export default router;
