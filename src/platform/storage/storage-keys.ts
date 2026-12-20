/** NG-518 — domain-typed storage keys (object-store ready). */

export type StorageDomain =
  | 'ACTIVITY_ATTACHMENT'
  | 'WIKI_ATTACHMENT'
  | 'WHITEBOARD_ATTACHMENT'
  | 'PORTAL_LOGO'
  | 'HELP_CENTRE_LOGO'
  | 'PORTAL_AVATAR'
  | 'USER_AVATAR'
  | 'CHALLENGE_STEP_IMAGE'
  | 'FORM_LOGO';

export const STORAGE_DOMAIN_PREFIXES = {
  ACTIVITY_ATTACHMENT: 'activities/attachments',
  WIKI_ATTACHMENT: 'wiki/attachments',
  WHITEBOARD_ATTACHMENT: 'whiteboards/attachments',
  CHALLENGE_STEP_IMAGE: 'challenges/steps',
  FORM_LOGO: 'forms/logos',
  PORTAL_LOGO: 'portals/logos',
  HELP_CENTRE_LOGO: 'system/help-centre/logos',
  PORTAL_AVATAR: 'portals/avatars',
} as const satisfies Record<Exclude<StorageDomain, 'USER_AVATAR'>, string>;

export function createPartitionedStorageKey(fileId: string): string {
  const normalized = fileId.trim().toLowerCase();
  if (normalized.length < 4) {
    throw new Error('fileId must be at least 4 characters');
  }

  return `${normalized.slice(0, 2)}/${normalized.slice(2, 4)}/${normalized}`;
}

function extForAvatarMime(mimeType: string): string {
  const m = (mimeType || '').toLowerCase();
  if (m.includes('webp')) return 'webp';
  if (m.includes('jpeg') || m.includes('jpg')) return 'jpg';
  if (m.includes('png')) return 'png';
  if (m.includes('gif')) return 'gif';
  return 'bin';
}

/** `users/avatars/{userId}/{storedFileId}.{ext}` — business id in path (NG-511). */
export function createUserAvatarStorageKey(userId: string, fileId: string, mimeType: string): string {
  const uid = userId.trim().toLowerCase();
  const fid = fileId.trim().toLowerCase();
  return `users/avatars/${uid}/${fid}.${extForAvatarMime(mimeType)}`;
}

export function createStorageKeyForDomain(
  domain: StorageDomain,
  fileId: string,
  options?: { userId?: string; mimeType?: string }
): string {
  if (domain === 'USER_AVATAR') {
    if (!options?.userId) {
      throw new Error('USER_AVATAR requires userId');
    }
    return createUserAvatarStorageKey(
      options.userId,
      fileId,
      options.mimeType ?? 'application/octet-stream'
    );
  }

  if(domain==='PORTAL_LOGO')return 'portals/logos/'+fileId+'.png';
  if(domain==='HELP_CENTRE_LOGO')return 'system/help-centre/logos/'+fileId+'.png';
  const prefix = STORAGE_DOMAIN_PREFIXES[domain];
  return `${prefix}/${createPartitionedStorageKey(fileId)}`;
}

export function createActivityAttachmentStorageKey(fileId: string): string {
  return createStorageKeyForDomain('ACTIVITY_ATTACHMENT', fileId);
}

export function createWikiAttachmentStorageKey(fileId: string): string {
  return createStorageKeyForDomain('WIKI_ATTACHMENT', fileId);
}

export function createWhiteboardAttachmentStorageKey(fileId: string): string {
  return createStorageKeyForDomain('WHITEBOARD_ATTACHMENT', fileId);
}
