import { SEARCH_EXCERPT_MAX_LEN } from './search-fts-config.js';

/** NG-605-P1: shared plain-text stripper for activity description + wiki markdown. */
export function stripPlainTextForSearch(
  raw: string | null | undefined,
  maxLen: number = SEARCH_EXCERPT_MAX_LEN,
): string {
  if (!raw) return '';

  let text = raw
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]+`/g, ' ')
    .replace(/<img\b[^>]*>/gi, ' ')
    .replace(/!\[[^\]]*]\([^)]+\)/g, ' ')
    .replace(/\[([^\]]+)]\([^)]+\)/g, '$1')
    .replace(/#{1,6}\s+/g, '')
    .replace(/[*_~`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (text.length > maxLen) {
    return text.slice(0, maxLen);
  }
  return text;
}
