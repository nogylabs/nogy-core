import { randomUUID } from 'node:crypto';

export const ROUTE_CODE_LENGTHS = [12, 16, 20, 24, 32] as const;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

export function uuidHex(id: string): string {
  return id.replace(/-/g, '').toLowerCase();
}

export function routeCodeCandidates(id: string): string[] {
  const hex = uuidHex(id);
  if (!/^[0-9a-f]{32}$/.test(hex)) return [];
  return ROUTE_CODE_LENGTHS.map((length) => hex.slice(-length));
}

/** Trailing code after the last hyphen. Exact length only; no prefix match. */
export function parseTrailingRouteCode(token: string): string | null {
  const hyphen = token.lastIndexOf('-');
  if (hyphen <= 0 || hyphen === token.length - 1) return null;
  const code = token.slice(hyphen + 1).toLowerCase();
  if (!(ROUTE_CODE_LENGTHS as readonly number[]).includes(code.length)) return null;
  if (!/^[0-9a-f]+$/.test(code)) return null;
  return code;
}

export async function allocateRouteCode(
  id: string,
  taken: (code: string) => Promise<boolean>,
): Promise<string> {
  for (const code of routeCodeCandidates(id)) {
    if (!(await taken(code))) return code;
  }
  throw new Error('Unable to allocate a unique route code');
}

type RouteCodeFinder = {
  findUnique(args: {
    where: { routeCode: string };
    select: { id: true };
  }): Promise<{ id: string } | null>;
};

export async function allocateRoutedIdentity(
  model: RouteCodeFinder,
): Promise<{ id: string; routeCode: string }> {
  const id = randomUUID();
  const routeCode = await allocateRouteCode(id, async (code) => {
    const existing = await model.findUnique({
      where: { routeCode: code },
      select: { id: true },
    });
    return Boolean(existing);
  });
  return { id, routeCode };
}

export function displaySlug(name: string, fallback: 'board' | 'page' | 'whiteboard'): string {
  const base = name
    .toLowerCase()
    .trim()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 200);
  return base || fallback;
}
