import { hostedSetup, setupGeneration } from './install-bootstrap-token-store.js';
import { randomBytes } from 'node:crypto';

const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
/** Canonical install-wizard session header (rebrand). */
const HEADER = 'x-nogy-setup-session';
/** Legacy header — still accepted for one-release dual-read. */
const LEGACY_HEADERS = ['x-nogira-setup-session', 'X-Nogira-Setup-Session'] as const;

type SetupSession = {
  id: string;
  generation: string;
  expiresAt: number;
};

const sessions = new Map<string, SetupSession>();

export const SETUP_SESSION_HEADER = HEADER;

export function createSetupSession(generation: string): { sessionId: string; expiresAt: string } {
  const sessionId = randomBytes(32).toString('base64url');
  const expiresAt = Date.now() + SESSION_TTL_MS;
  sessions.set(sessionId, { id: sessionId, expiresAt, generation });
  return { sessionId, expiresAt: new Date(expiresAt).toISOString() };
}

export function isValidSetupSession(sessionId: string | undefined | null): boolean {
  if (!sessionId?.trim()) return false;
  const row = sessions.get(sessionId.trim());
  if (!row) return false;
  if (row.expiresAt <= Date.now() || (hostedSetup() && row.generation !== setupGeneration())) {
    sessions.delete(sessionId.trim());
    return false;
  }
  return true;
}

export function readSetupSessionFromRequest(req: {
  header(name: string): string | undefined;
}): string | null {
  const raw =
    req.header(SETUP_SESSION_HEADER) ||
    req.header('X-Nogy-Setup-Session') ||
    LEGACY_HEADERS.map((h) => req.header(h)).find((v) => Boolean(v?.trim()));
  return raw?.trim() || null;
}

export function clearAllSetupSessions(): void {
  sessions.clear();
}
