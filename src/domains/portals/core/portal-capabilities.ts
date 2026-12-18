/**
 * Shared portal management predicate (aligned with registry.authorize).
 * Active owners or MANAGER members with CONFIGURE_WORKSPACE may manage portals.
 */
export type PortalManageFacts = {
  lifecycleStatus: string | null | undefined;
  isOwner: boolean;
  isManagerWithConfigure: boolean;
  isSystemOrAdmin: boolean;
};

export function canManagePortalsFromFacts(facts: PortalManageFacts): boolean {
  if (facts.lifecycleStatus === 'ARCHIVED') return false;
  if (facts.isSystemOrAdmin) return true;
  if (facts.isOwner) return true;
  return facts.isManagerWithConfigure;
}
