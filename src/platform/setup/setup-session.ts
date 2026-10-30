import { randomBytes } from 'node:crypto';

const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const HEADER = 'x-nogira-setup-session';

type SetupSession = {
  id: string;
  expiresAt: number;
};

const sessions = new Map<string, SetupSession>();

export const SETUP_SESSION_HEADER = HEADER;

export function createSetupSession(): { sessionId: string; expiresAt: string } {
  const sessionId = randomBytes(32).toString('base64url');
  const expiresAt = Date.now() + SESSION_TTL_MS;
  sessions.set(sessionId, { id: sessionId, expiresAt });
  return { sessionId, expiresAt: new Date(expiresAt).toISOString() };
}

export function isValidSetupSession(sessionId: string | undefined | null): boolean {
  if (!sessionId?.trim()) return false;
  const row = sessions.get(sessionId.trim());
  if (!row) return false;
  if (row.expiresAt <= Date.now()) {
    sessions.delete(sessionId.trim());
    return false;
  }
  return true;
}

export function readSetupSessionFromRequest(req: {
  header(name: string): string | undefined;
}): string | null {
  const raw = req.header(SETUP_SESSION_HEADER) || req.header('X-Nogira-Setup-Session');
  return raw?.trim() || null;
}

export function clearAllSetupSessions(): void {
  sessions.clear();
}
