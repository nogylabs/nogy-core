/**
 * NG-722-P14 — server-side wiki block parser (parity with nogy-ui wiki-block-parse).
 * Macro blocks are typed here; PDF export renders them as static fallbacks.
 */
import type { MacroBlock, WikiBlock, WikiMacroToken } from './wiki-block-types.js';

type SpecialMatch = {
  index: number;
  end: number;
  block: WikiBlock;
};

const ATTR_RE = /(\w[\w-]*)="([^"]*)"/g;
const BODY_MACRO_RE = /\{\{([a-z][\w-]*)([^}]*)\}\}([\s\S]*?)\{\{\/\1\}\}/g;
const VOID_MACRO_RE = /\{\{([a-z][\w-]*)([^}]*)\}\}/g;
const CODE_FENCE_RE = /^```([^\n]*)\n[\s\S]*?\n```[ \t]*(?=\n|$)/gm;
/** CommonMark thematic breaks: ---, ***, ___ (NG-722-P16). */
const SEPARATOR_RE = /^ {0,3}(-{3,}|\*{3,}|_{3,})[ \t]*(?=\n|$)/gm;
const FIGURE_RE = /^<figure\b[\s\S]*?<\/figure>[ \t]*(?=\n|$)/gim;

function parseAttributes(raw: string): Record<string, string> {
  const attributes: Record<string, string> = {};
  ATTR_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ATTR_RE.exec(raw)) !== null) {
    attributes[match[1]] = match[2];
  }
  return attributes;
}

function createTextBlock(id: string, position: number, markdown: string): WikiBlock {
  return { id, position, type: 'text', markdown };
}

function createMacroBlock(id: string, position: number, token: WikiMacroToken): MacroBlock {
  return {
    id,
    position,
    type: 'macro',
    macroType: token.macroType,
    attributes: token.attributes,
    body: token.body,
    raw: token.raw,
  };
}

function getHtmlAttr(raw: string, attr: string): string | undefined {
  const match = new RegExp(`${attr}="([^"]*)"`, 'i').exec(raw);
  return match?.[1];
}

function getImageAlign(raw: string): 'left' | 'center' | 'right' | undefined {
  const match = /(?:nogy|nogira)-img-align-(left|center|right)/i.exec(raw);
  return match?.[1] as 'left' | 'center' | 'right' | undefined;
}

function findRegexMatch(regex: RegExp, markdown: string, fromIndex: number) {
  regex.lastIndex = fromIndex;
  return regex.exec(markdown);
}

function findNextSpecial(markdown: string, fromIndex: number, nextId: () => string): SpecialMatch | null {
  const candidates: SpecialMatch[] = [];
  const bodyMacro = findRegexMatch(BODY_MACRO_RE, markdown, fromIndex);
  if (bodyMacro) {
    const token: WikiMacroToken = {
      macroType: bodyMacro[1],
      attributes: parseAttributes(bodyMacro[2]),
      body: bodyMacro[3],
      raw: bodyMacro[0],
    };
    candidates.push({
      index: bodyMacro.index,
      end: bodyMacro.index + bodyMacro[0].length,
      block: createMacroBlock(nextId(), 0, token),
    });
  }

  const voidMacro = findRegexMatch(VOID_MACRO_RE, markdown, fromIndex);
  if (voidMacro) {
    const token: WikiMacroToken = {
      macroType: voidMacro[1],
      attributes: parseAttributes(voidMacro[2]),
      raw: voidMacro[0],
    };
    candidates.push({
      index: voidMacro.index,
      end: voidMacro.index + voidMacro[0].length,
      block: createMacroBlock(nextId(), 0, token),
    });
  }

  const codeFence = findRegexMatch(CODE_FENCE_RE, markdown, fromIndex);
  if (codeFence) {
    const raw = codeFence[0];
    const firstLineEnd = raw.indexOf('\n');
    const lang = codeFence[1].trim();
    const source = raw.slice(firstLineEnd + 1, raw.lastIndexOf('\n```'));
    if (lang.toLowerCase() === 'mermaid') {
      candidates.push({
        index: codeFence.index,
        end: codeFence.index + raw.length,
        block: {
          id: nextId(),
          position: 0,
          type: 'diagram',
          source,
          raw,
        },
      });
    } else {
      candidates.push({
        index: codeFence.index,
        end: codeFence.index + raw.length,
        block: {
          id: nextId(),
          position: 0,
          type: 'code',
          lang,
          source,
          raw,
        },
      });
    }
  }

  const figure = findRegexMatch(FIGURE_RE, markdown, fromIndex);
  if (figure) {
    const raw = figure[0];
    const width = Number(getHtmlAttr(raw, 'width'));
    candidates.push({
      index: figure.index,
      end: figure.index + raw.length,
      block: {
        id: nextId(),
        position: 0,
        type: 'image',
        src: getHtmlAttr(raw, 'src') ?? '',
        alt: getHtmlAttr(raw, 'alt'),
        width: Number.isFinite(width) && width > 0 ? width : undefined,
        align: getImageAlign(raw),
        raw,
      },
    });
  }

  const separator = findRegexMatch(SEPARATOR_RE, markdown, fromIndex);
  if (separator) {
    candidates.push({
      index: separator.index,
      end: separator.index + separator[0].length,
      block: { id: nextId(), position: 0, type: 'separator' },
    });
  }

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    if (a.index !== b.index) return a.index - b.index;
    return b.end - a.end;
  });
  return candidates[0];
}

export function markdownToBlocks(markdown: string): WikiBlock[] {
  const blocks: WikiBlock[] = [];
  let index = 0;
  let counter = 0;
  const nextId = () => `wiki-block-${counter++}`;

  while (index < markdown.length) {
    const special = findNextSpecial(markdown, index, nextId);
    if (!special) {
      blocks.push(createTextBlock(nextId(), blocks.length, markdown.slice(index)));
      break;
    }

    if (special.index > index) {
      blocks.push(createTextBlock(nextId(), blocks.length, markdown.slice(index, special.index)));
    }

    blocks.push({ ...special.block, position: blocks.length });
    index = special.end;
  }

  return blocks;
}
