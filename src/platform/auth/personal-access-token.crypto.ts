import { randomBytes } from 'node:crypto';
import argon2 from 'argon2';
import { PAT_PREFIX, PAT_PREFIX_LENGTH, PAT_RANDOM_BYTES } from './personal-access-token.constants.js';

export function generateOpaquePat(): string {
  const secret = randomBytes(PAT_RANDOM_BYTES).toString('base64url');
  return `${PAT_PREFIX}${secret}`;
}

export function extractPatPrefix(token: string): string {
  return token.slice(0, PAT_PREFIX_LENGTH);
}

export function isPersonalAccessToken(token: string): boolean {
  return token.startsWith(PAT_PREFIX) && token.length > PAT_PREFIX_LENGTH;
}

export async function hashPat(token: string): Promise<string> {
  return argon2.hash(token, { type: argon2.argon2id });
}

export async function verifyPatHash(hash: string, token: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, token);
  } catch {
    return false;
  }
}
