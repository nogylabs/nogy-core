import { Router } from 'express';
import { ActivityEventType } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { generateJiraRank, getHighestRank, calculateRankBetween } from '../lib/rank.js';
import { buildCompletionEvents, createActivityEvent, isDoneStatus } from '../services/activity-events.service.js';

const router = Router();

// POST /api/activities - Create activity (Authenticated users only)
router.post('/', authenticateToken, async (req, res) => {
  try {
    const {
      workspaceId,
      activityTypeId,
      summary,
      description,
      assigneeId,
      reporterId: requestedReporterId,
      startDate,
      dueDate,
      tags,
      customFields,
    } = req.body;

    // Validate required fields
    if (!workspaceId || !activityTypeId || !summary) {
      return res.status(400).json({ error: 'workspaceId, activityTypeId, and summary are required' });
    }

    // Get workspace to validate and generate key
    const workspace = await prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: {
        id: true,
        slug: true,
        screenSchemeId: true,
        activityTypeSchemeId: true,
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

    if (!workspace.screenSchemeId) {
      return res.status(400).json({ error: 'Workspace must have a Screen Scheme configured before creating activities' });
    }

    // Validate activity type belongs to workspace's type scheme
    if (workspace.activityTypeSchemeId) {
      const typeInScheme = await prisma.activityTypeSchemeAssignment.findFirst({
        where: {
          typeId: activityTypeId,
          schemeLevel: {
            schemeId: workspace.activityTypeSchemeId,
          },
        },
      });

      if (!typeInScheme) {
        return res.status(400).json({ error: 'Activity type not available in this workspace' });
      }
    }

    // Get reporter (current user) from JWT token
    const currentUserId = (req as any).user.userId;
    const reporterId = requestedReporterId || currentUserId;

    // Get default "To Do" status
    const todoStatus = await prisma.activityStatus.findFirst({
      where: { key: 'TODO' },
    });

    if (!todoStatus) {
      return res.status(500).json({ error: 'Default status not found. Please seed activity statuses.' });
    }

    // Generate activity key: SLUG-SEQ
    const sequence = workspace._count.activities + 1;
    const activityKey = `${workspace.slug}-${sequence}`;

    // Get highest rank for this workspace (to place new activity at the end)
    const existingActivities = await prisma.activity.findMany({
      where: { workspaceId },
      select: { rank: true },
      orderBy: { rank: 'desc' },
      take: 1,
    });

    const existingRanks = existingActivities.map(a => a.rank).filter(r => r !== null) as string[];
    const newRank = getHighestRank(existingRanks);

    const completedAt = isDoneStatus(todoStatus) ? new Date() : null;

    const activity = await prisma.$transaction(async (tx) => {
      // Create activity
      const createdActivity = await tx.activity.create({
        data: {
          key: activityKey,
          workspaceId,
          activityTypeId,
          currentStatusId: todoStatus.id,
          summary,
          description: description || null,
          creatorId: currentUserId,
          reporterId,
          assigneeId: assigneeId || null,
          rank: newRank,
          startDate: startDate || null,
          dueDate: dueDate || null,
          completedAt,
          tags: Array.isArray(tags) ? tags : undefined,
        },
        include: {
          activityType: {
            select: {
              key: true,
              name: true,
              icon: true,
              color: true,
            },
          },
          currentStatus: {
            select: {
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
        },
      });

      // Create custom field values if provided
      if (customFields && Array.isArray(customFields)) {
        for (const cf of customFields) {
          const { fieldId, stringValue, textValue, numberValue, boolValue, dateValue, dateTimeValue, urlValue, optionId, userId, multiOptionIds, multiUserIds } = cf;

          // Create the base field value
          const fieldValue = await tx.activityFieldValue.create({
            data: {
              activityId: createdActivity.id,
              fieldId,
              stringValue: stringValue || null,
              textValue: textValue || null,
              numberValue: numberValue != null ? parseFloat(numberValue) : null,
              boolValue: boolValue != null ? boolValue : null,
              dateValue: dateValue || null,
              dateTimeValue: dateTimeValue || null,
              urlValue: urlValue || null,
              optionId: optionId || null,
              userId: userId || null,
            },
          });

          // Handle multi-select options
          if (multiOptionIds && Array.isArray(multiOptionIds)) {
            for (let i = 0; i < multiOptionIds.length; i++) {
              await tx.activityFieldOptionValue.create({
                data: {
                  valueId: fieldValue.id,
                  optionId: multiOptionIds[i],
                  orderIndex: i,
                },
              });
            }
          }

          // Handle multi-user fields
          if (multiUserIds && Array.isArray(multiUserIds)) {
            for (const uid of multiUserIds) {
              await tx.activityFieldUserValue.create({
                data: {
                  valueId: fieldValue.id,
                  userId: uid,
                },
              });
            }
          }
        }
      }

      await createActivityEvent(tx, {
        activityId: createdActivity.id,
        type: ActivityEventType.CREATED,
        actorId: currentUserId,
        toValue: todoStatus,
        meta: { key: createdActivity.key },
      });

      return createdActivity;
    });

    res.status(201).json({
      success: true,
      activity,
    });
  } catch (error: any) {
    console.error('Create activity error:', error);
    if (error.code === 'P2002') {
      res.status(400).json({ error: 'Activity key already exists' });
    } else {
      res.status(500).json({ error: 'Failed to create activity' });
    }
  }
});

// PATCH /api/activities/reorder-bulk - Bulk reorder activities
// MUST come before /:identifier routes to avoid route matching conflicts
router.patch('/reorder-bulk', authenticateToken, async (req, res) => {
  try {
    const { activityIds, workspaceId } = req.body;

    if (!Array.isArray(activityIds)) {
      return res.status(400).json({ error: 'activityIds must be an array' });
    }

    if (!workspaceId) {
      return res.status(400).json({ error: 'workspaceId is required' });
    }

    if (activityIds.length === 0) {
      return res.json({ success: true });
    }

    // Get all activities in workspace ordered by rank
    const allActivities = await prisma.activity.findMany({
      where: { workspaceId },
      select: { id: true, rank: true },
      orderBy: [
        { rank: 'asc' },
        { createdAt: 'desc' },
      ],
    });

    // Create sets for quick lookup
    const reorderedSet = new Set(activityIds);
    const isFullReorder = activityIds.length === allActivities.length;

    if (isFullReorder) {
      // Full reorder: all activities are being reordered
      const updates: Array<{ id: string; rank: string }> = [];
      for (let i = 0; i < activityIds.length; i++) {
        const activityId = activityIds[i];
        const beforeRank = i > 0 ? updates[i - 1].rank : null;
        const afterRank = null;
        const newRank = i === 0 
          ? generateJiraRank(1)
          : calculateRankBetween(beforeRank, afterRank);
        updates.push({ id: activityId, rank: newRank });
      }

      await prisma.$transaction(
        updates.map(({ id, rank }) =>
          prisma.activity.update({
            where: { id },
            data: { rank },
          })
        )
      );
    } else {
      // Partial reorder: only some activities are being reordered (page-level)
      const updates: Array<{ id: string; rank: string }> = [];
      
      const existingRanks = allActivities
        .map(a => a.rank)
        .filter((r): r is string => r !== null);
      
      const startRank = existingRanks.length > 0
        ? getHighestRank(existingRanks)
        : generateJiraRank(1);
      
      for (let i = 0; i < activityIds.length; i++) {
        const activityId = activityIds[i];
        const beforeRank = i > 0 ? updates[i - 1].rank : null;
        const afterRank = null;
        const newRank = i === 0 
          ? startRank
          : calculateRankBetween(beforeRank, afterRank);
        updates.push({ id: activityId, rank: newRank });
      }

      await prisma.$transaction(
        updates.map(({ id, rank }) =>
          prisma.activity.update({
            where: { id },
            data: { rank },
          })
        )
      );
    }

    res.json({ success: true });
  } catch (error: any) {
    console.error('Bulk reorder activities error:', error);
    res.status(500).json({ error: 'Failed to bulk reorder activities' });
  }
});

// PATCH /api/activities/:id/move-to-status - Move activity to new status (validates workflow transitions)
router.patch('/:id/move-to-status', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const { statusId } = req.body;

    if (!statusId) {
      return res.status(400).json({ error: 'statusId is required' });
    }

    const activity = await prisma.activity.findUnique({
      where: { id },
      include: {
        currentStatus: true,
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

    const targetStatus = await prisma.activityStatus.findUnique({
      where: { id: statusId },
    });

    if (!targetStatus) {
      return res.status(404).json({ error: 'Target status not found' });
    }

    // Validate transition exists in workflow
    if (activity.workspace.activityFlowSchema) {
      const assignment = activity.workspace.activityFlowSchema.assignments.find(
        a => a.activityTypeId === activity.activityTypeId
      );

      if (assignment && assignment.flow.latestPublishedVersionId) {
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

        if (flowVersion) {
          const currentStatusNode = flowVersion.nodes.find(
            node => node.statusId === activity.currentStatusId
          );

          if (currentStatusNode) {
            const hasValidTransition = flowVersion.transitions.some(
              t => t.fromNodeId === currentStatusNode.id && 
                   t.toNode.statusId === statusId
            );

            if (!hasValidTransition) {
              return res.status(400).json({ 
                error: 'Invalid status transition: no workflow transition exists from current status to target status' 
              });
            }
          }
        }
      }
    }

    const actorId = (req as any).user.userId;
    const nextCompletedAt = isDoneStatus(targetStatus)
      ? activity.completedAt || new Date()
      : null;

    const updatedActivity = await prisma.$transaction(async (tx) => {
      const updated = await tx.activity.update({
        where: { id },
        data: {
          currentStatusId: statusId,
          completedAt: nextCompletedAt,
        },
        include: {
          activityType: {
            select: {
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
        },
      });

      await createActivityEvent(tx, {
        activityId: id,
        type: ActivityEventType.STATUS_CHANGED,
        actorId,
        fieldKey: 'currentStatus',
        fromValue: activity.currentStatus,
        toValue: targetStatus,
      });

      for (const completionEvent of buildCompletionEvents({
        activityId: id,
        actorId,
        previousCompletedAt: activity.completedAt,
        nextCompletedAt,
      })) {
        await createActivityEvent(tx, completionEvent);
      }

      return updated;
    });

    res.json(updatedActivity);
  } catch (error: any) {
    console.error('Move activity to status error:', error);
    res.status(500).json({ error: 'Failed to move activity to new status' });
  }
});

// PATCH /api/activities/:id - Update activity fields
router.patch('/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const { summary, description, assigneeId, reporterId, startDate, dueDate, tags, fieldUpdates } = req.body;

    const activity = await prisma.activity.findUnique({
      where: { id },
      include: {
        assignee: {
          select: {
            id: true,
            email: true,
            fullName: true,
          },
        },
      },
    });

    if (!activity) {
      return res.status(404).json({ error: 'Activity not found' });
    }

    const updateData: any = {};
    if (summary !== undefined) updateData.summary = summary;
    if (description !== undefined) updateData.description = description;
    if (assigneeId !== undefined) updateData.assigneeId = assigneeId || null;
    if (reporterId !== undefined) updateData.reporterId = reporterId;
    if (startDate !== undefined) updateData.startDate = startDate || null;
    if (dueDate !== undefined) updateData.dueDate = dueDate || null;
    if (tags !== undefined) updateData.tags = Array.isArray(tags) ? tags : [];

    const actorId = (req as any).user.userId;
    const shouldTrackAssignee = assigneeId !== undefined && (assigneeId || null) !== activity.assigneeId;
    const nextAssignee = shouldTrackAssignee && assigneeId
      ? await prisma.user.findUnique({
          where: { id: assigneeId },
          select: {
            id: true,
            email: true,
            fullName: true,
          },
        })
      : null;

    await prisma.$transaction(async (tx) => {
      if (Object.keys(updateData).length > 0) {
        await tx.activity.update({
          where: { id },
          data: updateData,
        });
      }

      if (shouldTrackAssignee) {
        await createActivityEvent(tx, {
          activityId: id,
          type: ActivityEventType.ASSIGNEE_CHANGED,
          actorId,
          fieldKey: 'assigneeId',
          fromValue: activity.assignee,
          toValue: nextAssignee,
        });
      }

      if (tags !== undefined) {
        await createActivityEvent(tx, {
          activityId: id,
          type: ActivityEventType.FIELD_CHANGED,
          actorId,
          fieldKey: 'tags',
          fromValue: activity.tags || [],
          toValue: Array.isArray(tags) ? tags : [],
        });
      }

      // Update field values if provided
      if (fieldUpdates && typeof fieldUpdates === 'object') {
        for (const [fieldId, value] of Object.entries(fieldUpdates)) {
          const field = await tx.fieldDefinition.findUnique({
            where: { id: fieldId },
            select: { key: true, name: true },
          });

          const fieldValue = await tx.activityFieldValue.findFirst({
            where: {
              activityId: id,
              fieldId,
            },
          });

          const previousValue = fieldValue?.stringValue ?? fieldValue?.numberValue ?? fieldValue?.boolValue ?? null;

          if (fieldValue) {
            await tx.activityFieldValue.update({
              where: { id: fieldValue.id },
              data: {
                stringValue: typeof value === 'string' ? value : null,
                numberValue: typeof value === 'number' ? value : null,
                boolValue: typeof value === 'boolean' ? value : null,
              },
            });
          } else {
            await tx.activityFieldValue.create({
              data: {
                activityId: id,
                fieldId,
                stringValue: typeof value === 'string' ? value : null,
                numberValue: typeof value === 'number' ? value : null,
                boolValue: typeof value === 'boolean' ? value : null,
              },
            });
          }

          const fieldKey = field?.key || '';
          const trackField = fieldKey.toLowerCase().includes('priority') || fieldKey.toLowerCase() === 'tags';
          if (trackField && previousValue !== value) {
            await createActivityEvent(tx, {
              activityId: id,
              type: ActivityEventType.FIELD_CHANGED,
              actorId,
              fieldKey: fieldKey || fieldId,
              fromValue: previousValue,
              toValue: value,
              meta: { fieldName: field?.name || fieldId },
            });
          }
        }
      }
    });

    // Fetch and return updated activity
    const updatedActivity = await prisma.activity.findUnique({
      where: { id },
      include: {
        activityType: {
          select: {
            key: true,
            name: true,
            icon: true,
            color: true,
          },
        },
        currentStatus: {
          select: {
            key: true,
            name: true,
            color: true,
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
      },
    });

    res.json(updatedActivity);
  } catch (error: any) {
    console.error('Update activity error:', error);
    res.status(500).json({ error: 'Failed to update activity' });
  }
});

// PATCH /api/activities/:id/reorder - Update activity rank for drag-and-drop ordering
router.patch('/:id/reorder', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const { rank } = req.body;

    if (!rank && rank !== null) {
      return res.status(400).json({ error: 'rank is required' });
    }

    const activity = await prisma.activity.findUnique({
      where: { id },
    });

    if (!activity) {
      return res.status(404).json({ error: 'Activity not found' });
    }

    await prisma.activity.update({
      where: { id },
      data: { rank: rank || null },
    });

    res.json({ success: true });
  } catch (error: any) {
    console.error('Reorder activity error:', error);
    res.status(500).json({ error: 'Failed to reorder activity' });
  }
});

export default router;
