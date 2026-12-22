import { displaySlug } from './route-code.js';

export function workspaceScreenPath(workspaceKey: string, suffix = ''): string {
  return `/workspaces/${workspaceKey}${suffix}`;
}

export function activityDetailPath(workspaceKey: string, activityKey: string): string {
  return `/workspaces/${workspaceKey}/activities/${activityKey}`;
}

export function boardTail(boardName: string, routeCode: string): string {
  return `/boards/${displaySlug(boardName, 'board')}-${routeCode}`;
}

export function wikiPageTail(title: string, routeCode: string): string {
  return `/wiki/${displaySlug(title, 'page')}-${routeCode}`;
}

export function whiteboardTail(title: string, routeCode: string): string {
  return `/whiteboards/${displaySlug(title, 'whiteboard')}-${routeCode}`;
}

export function boardPath(workspaceKey: string, boardName: string, routeCode: string): string {
  return `${workspaceScreenPath(workspaceKey)}${boardTail(boardName, routeCode)}`;
}

export function wikiPagePath(workspaceKey: string, title: string, routeCode: string): string {
  return `${workspaceScreenPath(workspaceKey)}${wikiPageTail(title, routeCode)}`;
}

export function whiteboardPath(workspaceKey: string, title: string, routeCode: string): string {
  return `${workspaceScreenPath(workspaceKey)}${whiteboardTail(title, routeCode)}`;
}
