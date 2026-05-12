/**
 * Kanban "Column color" hex allowlist — plan milestone/release line colors MUST use this set only (NG-071).
 * Keep in sync with `nogira-ui/src/shared/lib/kanbanColumnColors.ts`.
 */
export const PLAN_MARKER_LINE_COLOR_HEX = [
  '#64748b',
  '#3b82f6',
  '#22c55e',
  '#eab308',
  '#f97316',
  '#ef4444',
  '#a855f7',
  '#ec4899',
  '#6366f1',
  '#06b6d4',
] as const;

export const DEFAULT_PLAN_MARKER_LINE_COLOR = '#98A2B3';

export function coercePlanMarkerLineColor(input: unknown): string | 'invalid' {
  if (input == null || input === '') return DEFAULT_PLAN_MARKER_LINE_COLOR;
  if (typeof input !== 'string') return 'invalid';
  const raw = input.trim();
  const v = raw.toLowerCase();
  const found = PLAN_MARKER_LINE_COLOR_HEX.find((h) => h.toLowerCase() === v);
  return found ?? 'invalid';
}
