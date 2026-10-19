export type TocHeading = {
  level: number;
  text: string;
  slug: string;
};

export function slugifyHeading(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/** Extract H1–H3 headings, skipping macro blocks. */
export function extractHeadingsFromMarkdown(markdown: string, maxLevel = 3): TocHeading[] {
  const headings: TocHeading[] = [];
  const cleaned = markdown.replace(
    /\{\{callout[^}]*\}\}[\s\S]*?\{\{\/callout\}\}|\{\{[^}]+\}\}/g,
    '',
  );
  for (const line of cleaned.split('\n')) {
    const m = line.match(/^(#{1,3})\s+(.+)/);
    if (m) {
      const level = m[1].length;
      if (level > maxLevel) continue;
      const text = m[2].trim();
      headings.push({ level, text, slug: slugifyHeading(text) });
    }
  }
  return headings;
}
