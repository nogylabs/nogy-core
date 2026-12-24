export const CATALOGUE_MULTI_KEYS = new Set([
  'PRODUCT',
  'SERVICE',
  'COMPONENT',
  'VERSION',
  'FIX_VERSION',
]);

export type FieldOptionRef = {
  id: string;
  key?: string | null;
  label?: string | null;
};

const UUID_RE =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

export class MultiSelectValidationError extends Error {
  status = 422 as const;
  constructor(message: string) {
    super(message);
    this.name = 'MultiSelectValidationError';
  }
}

export function isCatalogueMultiKey(key: string | null | undefined): boolean {
  return Boolean(key && CATALOGUE_MULTI_KEYS.has(key));
}

function unique(ids: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function unwrapQuoted(value: string): string {
  let current = value.trim();
  for (let i = 0; i < 6; i += 1) {
    if (current.startsWith('"') && current.endsWith('"') && current.length >= 2) {
      try {
        const parsed = JSON.parse(current);
        if (typeof parsed === 'string') {
          current = parsed.trim();
          continue;
        }
      } catch {
        current = current.slice(1, -1).replace(/\\"/g, '"').trim();
        continue;
      }
    }
    break;
  }
  return current.replace(/\\"/g, '"').replace(/^"+|"+$/g, '').trim();
}

export function flattenMultiSelectTokens(raw: unknown, depth = 0): string[] {
  if (raw == null || depth > 8) return [];
  if (Array.isArray(raw)) {
    return raw.flatMap((item) => flattenMultiSelectTokens(item, depth + 1));
  }
  if (typeof raw !== 'string') return [String(raw)];
  const trimmed = raw.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('[') || (trimmed.startsWith('"') && trimmed.endsWith('"'))) {
    try {
      return flattenMultiSelectTokens(JSON.parse(trimmed), depth + 1);
    } catch {
      // Nested or comma-split leftovers are recovered against field options.
    }
  }
  return [trimmed];
}

function fragmentsOf(raw: unknown): string[] {
  const tokens = flattenMultiSelectTokens(raw);
  const out: string[] = [];
  for (const token of tokens) {
    out.push(token);
    const unquoted = unwrapQuoted(token);
    if (unquoted && unquoted !== token) out.push(unquoted);
    for (const part of token.split(/[\[\]",\\]+/)) {
      const trimmed = part.trim();
      if (trimmed) out.push(trimmed);
    }
  }
  const haystack = typeof raw === 'string' ? raw : JSON.stringify(raw ?? '');
  const uuids = haystack.match(UUID_RE) ?? [];
  out.push(...uuids);
  return out;
}

export function matchOptionId(token: string, options: FieldOptionRef[]): string | null {
  const candidates = unique([token.trim(), unwrapQuoted(token)].filter(Boolean));
  for (const candidate of candidates) {
    const byId = options.find((option) => option.id === candidate);
    if (byId) return byId.id;
    const lower = candidate.toLowerCase();
    const byKey = options.find((option) => (option.key || '').toLowerCase() === lower);
    if (byKey) return byKey.id;
    const byLabel = options.find((option) => (option.label || '').toLowerCase() === lower);
    if (byLabel) return byLabel.id;
  }
  return null;
}

export function recoverMultiSelectOptionIds(raw: unknown, options: FieldOptionRef[]): string[] {
  if (!options.length) return [];
  const ids: string[] = [];
  const add = (id: string | null) => {
    if (id && !ids.includes(id)) ids.push(id);
  };
  for (const fragment of fragmentsOf(raw)) add(matchOptionId(fragment, options));
  const haystack = (typeof raw === 'string' ? raw : JSON.stringify(raw ?? '')).toLowerCase();
  for (const option of options) {
    const label = (option.label || '').trim();
    if (label && haystack.includes(label.toLowerCase())) add(option.id);
  }
  return ids;
}

function encodingDebris(token: string, options: FieldOptionRef[]): boolean {
  if (/[\[\]"\\]/.test(token)) return true;
  return recoverMultiSelectOptionIds(token, options).length > 0;
}

export function resolveWriteMultiSelectOptionIds(
  raw: unknown,
  options: FieldOptionRef[],
): string[] {
  if (raw == null || raw === '') return [];
  if (!options.length) {
    throw new MultiSelectValidationError('Multiple-select field has no options');
  }
  const recovered = recoverMultiSelectOptionIds(raw, options);
  const tokens = flattenMultiSelectTokens(raw);
  const unknown = tokens.filter(
    (token) => !matchOptionId(token, options) && !encodingDebris(token, options),
  );
  if (unknown.length) {
    throw new MultiSelectValidationError(`Unknown option: ${unknown[0]}`);
  }
  if (tokens.length > 0 && recovered.length === 0) {
    throw new MultiSelectValidationError(`Unknown option: ${tokens[0]}`);
  }
  return recovered;
}

export function freeTextMultiSelectTokens(raw: unknown): string[] {
  if (raw == null || raw === '') return [];
  return unique(
    flattenMultiSelectTokens(raw)
      .map((token) => unwrapQuoted(token))
      .filter(Boolean),
  );
}

export function projectCustomMultiSelectValue(params: {
  multiOptionIds: string[];
  stringValue: string | null;
  options?: FieldOptionRef[];
}): string[] | string | null {
  if (params.multiOptionIds.length > 0) return params.multiOptionIds;
  if (params.options?.length) {
    const recovered = recoverMultiSelectOptionIds(params.stringValue, params.options);
    if (recovered.length > 0) return recovered;
  }
  if (typeof params.stringValue === 'string' && params.stringValue.trim().startsWith('[')) {
    const tokens = freeTextMultiSelectTokens(params.stringValue);
    if (tokens.length > 0) return tokens;
  }
  return params.stringValue;
}

export function projectCatalogueMultiSelectValue(stringValue: string | null): unknown {
  if (typeof stringValue === 'string' && stringValue.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(stringValue);
      return Array.isArray(parsed) ? parsed.map(String) : stringValue;
    } catch {
      return stringValue;
    }
  }
  return stringValue;
}
