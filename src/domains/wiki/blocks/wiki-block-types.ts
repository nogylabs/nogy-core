export type WikiBlock =
  | TextBlock
  | SeparatorBlock
  | CodeBlock
  | ImageBlock
  | DiagramBlock
  | MacroBlock
  | UnknownBlock;

export type WikiBlockBase = {
  id: string;
  position: number;
};

export type TextBlock = WikiBlockBase & {
  type: 'text';
  markdown: string;
};

export type SeparatorBlock = WikiBlockBase & {
  type: 'separator';
};

export type CodeBlock = WikiBlockBase & {
  type: 'code';
  lang: string;
  source: string;
  raw?: string;
};

export type ImageBlock = WikiBlockBase & {
  type: 'image';
  src: string;
  alt?: string;
  width?: number;
  align?: 'left' | 'center' | 'right';
  raw?: string;
};

export type DiagramBlock = WikiBlockBase & {
  type: 'diagram';
  source: string;
  raw?: string;
};

export type MacroBlock = WikiBlockBase & {
  type: 'macro';
  macroType: string;
  attributes: Record<string, string>;
  body?: string;
  raw?: string;
};

export type UnknownBlock = WikiBlockBase & {
  type: 'unknown';
  raw: string;
};

export type WikiMacroToken = {
  macroType: string;
  attributes: Record<string, string>;
  body?: string;
  raw: string;
};
