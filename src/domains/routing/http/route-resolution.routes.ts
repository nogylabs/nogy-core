import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import {
  assertCan,
  assertWorkspaceReadable,
  can,
} from '../../../platform/authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import {
  boardTail,
  whiteboardTail,
  wikiPageTail,
  workspaceScreenPath,
} from '../../../platform/routing/canonical-path.js';
import {
  isUuid,
  parseTrailingRouteCode,
} from '../../../platform/routing/route-code.js';

const router = Router();

type Kind = 'workspace' | 'activity' | 'board' | 'wiki' | 'whiteboard';

const KINDS = new Set<Kind>(['workspace', 'activity', 'board', 'wiki', 'whiteboard']);

function unavailable(res: { status: (code: number) => { json: (body: unknown) => void } }) {
  return res.status(404).json({ access: 'unavailable' });
}

const workspaceSelect = { id: true, slug: true, routeCode: true } as const;

async function findWorkspace(token: string) {
  if (isUuid(token)) {
    return prisma.workspace.findUnique({
      where: { id: token },
      select: workspaceSelect,
    });
  }
  const code = parseTrailingRouteCode(token);
  if (code) {
    return prisma.workspace.findUnique({
      where: { routeCode: code },
      select: workspaceSelect,
    });
  }
  return prisma.workspace.findUnique({
    where: { slug: token },
    select: workspaceSelect,
  });
}

async function workspaceTokenMatches(
  workspaceToken: string,
  workspaceId: string,
): Promise<boolean> {
  const labeled = await findWorkspace(workspaceToken);
  return labeled?.id === workspaceId;
}

function workspaceSuffix(pathname: string): string {
  const parts = pathname.split('/').filter(Boolean);
  if (parts[0] !== 'workspaces' || parts.length < 3) return '';
  return `/${parts.slice(2).join('/')}`;
}

router.get('/', authenticateToken, async (req: any, res) => {
  try {
    const workspaceToken = String(req.query.workspace || '');
    const kind = String(req.query.kind || '') as Kind;
    const resource = String(req.query.resource || '');
    const pathname = String(req.query.path || '');
    if (!workspaceToken || !KINDS.has(kind)) return unavailable(res);

    const userId = req.user.userId as string;
    const globalRole = req.user.globalRole as string | undefined;

    if (kind === 'workspace') {
      const workspace = await findWorkspace(workspaceToken);
      if (!workspace) return unavailable(res);
      try {
        await assertWorkspaceReadable(userId, globalRole, workspace.id);
      } catch (err) {
        if (err instanceof WorkspaceAuthzError) {
          return res.status(err.statusCode).json({ access: 'restricted' });
        }
        throw err;
      }
      const suffix = workspaceSuffix(pathname);
      return res.json({
        access: 'allowed',
        workspaceId: workspace.id,
        workspaceKey: workspace.slug,
        resourceId: null,
        workspacePath: workspaceScreenPath(workspace.slug),
        canonicalPath: workspaceScreenPath(workspace.slug, suffix),
      });
    }

    if (!resource) return unavailable(res);

    let workspaceId = '';
    let resourceId = '';
    let canonicalTail = '';
    let activityResolvedByKey = false;

    if (kind === 'activity') {
      let activity = isUuid(resource)
        ? await prisma.activity.findUnique({
            where: { id: resource },
            select: { id: true, key: true, routeCode: true, workspaceId: true, deletedAt: true },
          })
        : null;
      if (!activity) {
        const code = parseTrailingRouteCode(resource);
        if (code) {
          activity = await prisma.activity.findUnique({
            where: { routeCode: code },
            select: { id: true, key: true, routeCode: true, workspaceId: true, deletedAt: true },
          });
        }
      }
      if (!activity && !isUuid(resource)) {
        activity = await prisma.activity.findUnique({
          where: { key: resource },
          select: { id: true, key: true, routeCode: true, workspaceId: true, deletedAt: true },
        });
        activityResolvedByKey = Boolean(activity);
      }
      if (!activity || activity.deletedAt) return unavailable(res);
      workspaceId = activity.workspaceId;
      resourceId = activity.id;
      canonicalTail = `/activities/${activity.key}`;
    } else if (kind === 'board') {
      let board = isUuid(resource)
        ? await prisma.board.findUnique({
            where: { id: resource },
            select: { id: true, name: true, routeCode: true, workspaceId: true },
          })
        : null;
      if (!board) {
        const code = parseTrailingRouteCode(resource);
        if (code) {
          board = await prisma.board.findUnique({
            where: { routeCode: code },
            select: { id: true, name: true, routeCode: true, workspaceId: true },
          });
        }
      }
      if (!board) return unavailable(res);
      workspaceId = board.workspaceId;
      resourceId = board.id;
      canonicalTail = boardTail(board.name, board.routeCode);
    } else if (kind === 'wiki') {
      let page = isUuid(resource)
        ? await prisma.wikiPage.findUnique({
            where: { id: resource },
            select: {
              id: true,
              title: true,
              routeCode: true,
              wikiSpace: { select: { workspaceId: true } },
            },
          })
        : null;
      if (!page) {
        const code = parseTrailingRouteCode(resource);
        if (code) {
          page = await prisma.wikiPage.findUnique({
            where: { routeCode: code },
            select: {
              id: true,
              title: true,
              routeCode: true,
              wikiSpace: { select: { workspaceId: true } },
            },
          });
        }
      }
      if (!page) return unavailable(res);
      workspaceId = page.wikiSpace.workspaceId;
      resourceId = page.id;
      canonicalTail = wikiPageTail(page.title, page.routeCode);
    } else {
      let boardless = isUuid(resource)
        ? await prisma.whiteboard.findUnique({
            where: { id: resource },
            select: { id: true, title: true, routeCode: true, workspaceId: true },
          })
        : null;
      if (!boardless) {
        const code = parseTrailingRouteCode(resource);
        if (code) {
          boardless = await prisma.whiteboard.findUnique({
            where: { routeCode: code },
            select: { id: true, title: true, routeCode: true, workspaceId: true },
          });
        }
      }
      if (!boardless) return unavailable(res);
      workspaceId = boardless.workspaceId;
      resourceId = boardless.id;
      canonicalTail = whiteboardTail(boardless.title, boardless.routeCode);
    }

    const sameWorkspace = await workspaceTokenMatches(workspaceToken, workspaceId);
    if (activityResolvedByKey && !sameWorkspace) return unavailable(res);
    const workspace = await prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { id: true, slug: true, lifecycleStatus: true },
    });
    if (!workspace) return unavailable(res);
    if (kind === 'board' && workspace.lifecycleStatus === 'ARCHIVED' && sameWorkspace) {
      return unavailable(res);
    }

    try {
      await assertWorkspaceReadable(userId, globalRole, workspaceId);
      if (kind === 'activity' && globalRole !== 'SYSTEM_ADMIN' && globalRole !== 'ADMIN') {
        const allowed = await can(userId, globalRole, workspaceId, 'VIEW_ACTIVITIES');
        if (!allowed) throw new WorkspaceAuthzError('Access denied', 403);
      }
      if (kind === 'wiki') {
        await assertCan(userId, globalRole, workspaceId, 'VIEW_WIKI', { directResource: true });
      }
      if (kind === 'whiteboard') {
        await assertCan(userId, globalRole, workspaceId, 'VIEW_WHITEBOARD', { directResource: true });
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthzError) {
        if (!sameWorkspace) return unavailable(res);
        return res.status(err.statusCode).json({
          access: 'restricted',
          workspaceId,
          resourceId,
        });
      }
      throw err;
    }

    return res.json({
      access: 'allowed',
      workspaceId: workspace.id,
      workspaceKey: workspace.slug,
      resourceId,
      workspacePath: workspaceScreenPath(workspace.slug),
      canonicalPath: workspaceScreenPath(workspace.slug, canonicalTail),
    });
  } catch (error) {
    console.error('Route resolution error:', error);
    return res.status(500).json({ access: 'unavailable' });
  }
});

export default router;
