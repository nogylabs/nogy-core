/**
 * NG-512 — canonical markdown normalization before persist.
 * Client should mirror this logic on save (see nogira-ui normalize-wiki-markdown.ts).
 */
export function normalizeWikiMarkdown(input: string): string {
  const unified = input.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = unified.split('\n').map((line) => line.replace(/[ \t]+$/, ''));
  let result = lines.join('\n');
  if (result.length > 0 && !result.endsWith('\n')) {
    result += '\n';
  }
  return result;
}
