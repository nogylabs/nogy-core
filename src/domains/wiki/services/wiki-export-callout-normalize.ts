export type CalloutType = 'info' | 'warning' | 'decision' | 'success' | 'tip';

const CALLOUT_ALIASES: Record<string, CalloutType> = {
  info: 'info',
  warning: 'warning',
  decision: 'decision',
  success: 'success',
  tip: 'tip',
};

export function normalizeCalloutType(raw: string | undefined): CalloutType {
  const key = (raw ?? 'info').toLowerCase();
  return CALLOUT_ALIASES[key] ?? 'info';
}

/** Convert `> [!TYPE]` blocks to `{{callout}}` block form for unified rendering. */
export function normalizeCalloutMarkdown(markdown: string): string {
  const lines = markdown.split('\n');
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const m = lines[i].match(/^>\s*\[!(INFO|WARNING|DECISION|SUCCESS|TIP)\]\s*$/i);
    if (m) {
      const type = m[1].toLowerCase() as CalloutType;
      const body: string[] = [];
      i += 1;
      while (i < lines.length && lines[i].startsWith('>')) {
        body.push(lines[i].replace(/^>\s?/, ''));
        i += 1;
      }
      out.push(`{{callout type="${type}"}}${body.join('\n')}{{/callout}}`);
      continue;
    }
    out.push(lines[i]);
    i += 1;
  }
  return out.join('\n');
}
