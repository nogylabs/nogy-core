import { z } from 'zod';

const blocksMetadataSchema = z.object({
  required_status: z.array(z.string().min(1)).optional(),
});

export type BlocksLinkMetadata = {
  requiredStatus: string[];
};

export function parseBlocksLinkMetadata(metadata: unknown): BlocksLinkMetadata | null {
  if (!metadata || typeof metadata !== 'object') return null;
  const parsed = blocksMetadataSchema.safeParse(metadata);
  if (!parsed.success || !parsed.data.required_status?.length) return null;
  return { requiredStatus: parsed.data.required_status };
}

export function buildBlocksLinkMetadata(requiredStatus: string[]): Record<string, unknown> {
  return { required_status: requiredStatus };
}

export function validateBlocksRequiredStatus(
  relationshipType: string,
  metadata: unknown,
): string[] | undefined {
  if (relationshipType !== 'BLOCKS') return undefined;
  const parsed = parseBlocksLinkMetadata(metadata);
  if (!parsed) {
    throw new Error('BLOCKS links require metadata.required_status (non-empty string array)');
  }
  return parsed.requiredStatus;
}
