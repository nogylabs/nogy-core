import sharp from 'sharp';

const MAX_PREVIEW_WIDTH = 1600;
const PREVIEW_QUALITY = 82;

export function isRasterImageMime(mimeType: string): boolean {
  const m = mimeType.toLowerCase();
  return (
    m === 'image/jpeg' ||
    m === 'image/png' ||
    m === 'image/gif' ||
    m === 'image/webp'
  );
}

export type WikiImagePreviewResult = {
  buffer: Buffer;
  mimeType: string;
};

/**
 * Max width 1600 preview (NG-513).
 * GIFs keep animation (NG-772-P7) — never flatten to a still WebP frame.
 */
export async function buildWikiImagePreviewBuffer(
  input: Buffer,
  sourceMimeType?: string
): Promise<WikiImagePreviewResult> {
  const mime = (sourceMimeType || '').toLowerCase();
  if (mime === 'image/gif') {
    try {
      const buffer = await sharp(input, { animated: true })
        .rotate()
        .resize({ width: MAX_PREVIEW_WIDTH, withoutEnlargement: true })
        .gif()
        .toBuffer();
      return { buffer, mimeType: 'image/gif' };
    } catch {
      // Fall back to original bytes so animation is never discarded.
      return { buffer: input, mimeType: 'image/gif' };
    }
  }

  const buffer = await sharp(input)
    .rotate()
    .resize({ width: MAX_PREVIEW_WIDTH, withoutEnlargement: true })
    .webp({ quality: PREVIEW_QUALITY })
    .toBuffer();
  return { buffer, mimeType: 'image/webp' };
}
