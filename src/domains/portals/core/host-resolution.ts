import type { PortalDomain, PortalPolicy, WorkspacePortal } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { hostnameAllowed } from './validation.js';

type HostRow = Pick<WorkspacePortal, 'id'|'workspaceId'|'type'|'mode'|'name'|'branding'> &
  Pick<PortalPolicy, 'ingressMode'|'permittedSuffixes'|'reservedHosts'> &
  Pick<PortalDomain, 'challengeHash'|'primary'> & {
    primaryHost: string; bothVerified: boolean; bothTlsReady: boolean;
  };

export async function resolvePortalHost(host: string, purpose: 'ask' | 'readiness' | 'serve') {
  // A single statement observes changes to policy, portal, workspace and both domain
  // records together. Every request checks current state, including requests for assets.
  const [row] = await prisma.$queryRaw<HostRow[]>`
    SELECT p.id, p."workspaceId", p.type, CASE WHEN p.type='DOCUMENTATION' THEN
      CASE WHEN p."portalAccess"='PUBLIC' THEN 'PUBLIC'::"PortalMode" ELSE 'RESTRICTED'::"PortalMode" END
      ELSE p.mode END AS mode, p.name, p.branding,
           i."ingressMode", i."permittedSuffixes", i."reservedHosts",
           d."challengeHash", d."primary", main."hostnameAscii" AS "primaryHost",
           (d.state = 'VERIFIED' AND main.state = 'VERIFIED'
            AND d."routingState" = 'READY' AND main."routingState" = 'READY'
            AND d."proofValidUntil" > (now() AT TIME ZONE 'UTC')
            AND main."proofValidUntil" > (now() AT TIME ZONE 'UTC')) AS "bothVerified",
           (d."tlsState" = 'READY' AND main."tlsState" = 'READY') AS "bothTlsReady"
      FROM "PortalDomain" d
      JOIN "WorkspacePortal" p ON p.id = d."portalId"
      JOIN "PortalDomain" main ON main."portalId" = p.id AND main."primary" AND main."detachedAt" IS NULL
      JOIN "Workspace" w ON w.id = p."workspaceId"
      JOIN "PortalPolicy" i ON i.id = 'INSTANCE' AND i.enabled
     WHERE d."hostnameAscii" = ${host} AND d."detachedAt" IS NULL AND d.state <> 'DISABLED'
       AND main.state <> 'DISABLED' AND p."archivedAt" IS NULL AND p."desiredEnabled"
       AND w."lifecycleStatus" = 'ACTIVE'`;
  if (!row || !hostnameAllowed(host,row) || !hostnameAllowed(row.primaryHost,row)) return null;
  const suffix = process.env.NOGY_PORTAL_HOST_SUFFIX || '';
  const preview = purpose === 'serve' && process.env.PORTAL_LOOPBACK_PREVIEWS === 'true' && row.primary &&
    (([`doc${suffix}.localhost`, `doc-lab${suffix}.localhost`].includes(host) && row.type === 'DOCUMENTATION') ||
     ([`support${suffix}.localhost`, `support-lab${suffix}.localhost`].includes(host) && row.type === 'SERVICE_DESK'));
  if (!preview && (!row.bothVerified || (purpose === 'ask' && row.ingressMode !== 'MANAGED_CADDY') ||
      (purpose === 'serve' && !row.bothTlsReady))) return null;
  return { id: row.id, workspaceId: row.workspaceId, type: row.type, mode: row.mode, name: row.name,
    branding: row.branding, primaryHost: row.primaryHost, challengeHash: row.challengeHash, preview };
}
