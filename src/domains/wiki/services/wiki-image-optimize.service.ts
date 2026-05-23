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

/** Max width 1600, WebP ~82 quality, EXIF stripped (NG-513). */
export async function buildWikiImagePreviewBuffer(input: Buffer): Promise<Buffer> {
  return sharp(input)
    .rotate()
    .resize({ width: MAX_PREVIEW_WIDTH, withoutEnlargement: true })
    .webp({ quality: PREVIEW_QUALITY })
    .toBuffer();
}
