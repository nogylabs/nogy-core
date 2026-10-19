import prisma from '../../../platform/persistence/prisma.js';
import type { WhiteboardActor } from '../whiteboard-authz.js';
import type { WhiteboardDetailDto } from '../dto/whiteboard.dto.js';
import { parseWhiteboardDocument } from './whiteboard-document.schema.js';
import { createWhiteboard, WhiteboardNotFoundError } from './whiteboard.service.js';

/** Duplicate whiteboard document with `(clone)` title suffix — NG-715-P16. */
export async function cloneWhiteboard(args: {
  workspaceId: string;
  whiteboardId: string;
  actor: WhiteboardActor;
}): Promise<WhiteboardDetailDto> {
  const source = await prisma.whiteboard.findFirst({
    where: {
      id: args.whiteboardId,
      workspaceId: args.workspaceId,
      archivedAt: null,
    },
    select: {
      title: true,
      description: true,
      documentJson: true,
    },
  });

  if (!source) throw new WhiteboardNotFoundError();

  return createWhiteboard({
    workspaceId: args.workspaceId,
    actor: args.actor,
    title: `${source.title} (clone)`,
    description: source.description,
    documentJson: parseWhiteboardDocument(source.documentJson),
  });
}
