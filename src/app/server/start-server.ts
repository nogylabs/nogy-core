import express from 'express';
import { startPortalIngress } from '../../domains/portals/http/portal-ingress.js';
import { startCheckListener } from '../../domains/portals/http/check-listener.js';
import cors from 'cors';
import dotenv from 'dotenv';
import { registerModules } from '../modules.js';
import { initializeStorage } from '../../platform/storage/init-storage.js';
import { getEffectiveDatabaseUrl } from '../../platform/setup/application-config.js';
import { runPrismaMigrateDeployWithRetry } from '../../platform/setup/run-migrations.js';
import { bootstrapWarmInstance, bootstrapColdInstance } from '../../platform/setup/bootstrap-runner.js';
import { getSetupStatus } from '../../platform/setup/setup-status.service.js';
import { createAdminFromEnv } from '../../admin-recovery.js';
import { getWikiMaxUploadBytes } from '../../domains/wiki/services/wiki-attachment.service.js';
import { pdfGeneratorService } from '../../domains/wiki/services/pdf-generator.service.js';
import { applySmtpEnvToInstanceIfEmpty } from '../../platform/email/apply-smtp-env-to-instance.js';
import { ensureInstallBootstrapToken, hostedSetup } from '../../platform/setup/install-bootstrap-token-store.js';
import { initJwtSecret, WeakJwtSecretError } from '../../platform/auth/jwt-secret.js';
import { envNogy } from '../../platform/env/nogy-env.js';
import { resolveCorsOrigin } from './cors-origin.js';

dotenv.config();

function registerPdfGeneratorShutdown(): void {
  const shutdown = () => {
    void pdfGeneratorService.shutdown();
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

/** JSON body cap for MCP base64 uploads (~33% overhead + JSON wrapper). */
function expressJsonBodyLimitBytes(): number {
  const uploadMax = getWikiMaxUploadBytes();
  return Math.ceil((uploadMax * 4) / 3) + 1_048_576;
}

function readEnvAdmin():
  | { email: string; password: string; fullName: string }
  | null {
  const fullName = envNogy(process.env, 'SETUP_ADMIN_FULL_NAME')?.trim() || 'System Administrator';
  const email = envNogy(process.env, 'SETUP_ADMIN_EMAIL')?.trim();
  const password = envNogy(process.env, 'SETUP_ADMIN_PASSWORD');
  if (email && password) {
    return { email, password, fullName };
  }
  const emergencyEmail = process.env.EMERGENCY_ADMIN_EMAIL?.trim();
  const emergencyPassword = process.env.EMERGENCY_ADMIN_PASSWORD;
  if (emergencyEmail && emergencyPassword) {
    return { email: emergencyEmail, password: emergencyPassword, fullName };
  }
  return null;
}

async function runStartupInitialization(): Promise<void> {
  const databaseUrl = getEffectiveDatabaseUrl();
  if (!databaseUrl) {
    console.log('[setup] No DATABASE_URL — setup wizard required');
    await ensureInstallBootstrapToken();
    return;
  }

  process.env.DATABASE_URL = databaseUrl;

  try {
    await runPrismaMigrateDeployWithRetry(databaseUrl);
  } catch (e) {
    console.error('[setup] migrate deploy failed:', e);
    await ensureInstallBootstrapToken();
    return;
  }

  const status = await getSetupStatus();
  if (status.setupCompleted) {
    const { markInstanceInitializedOnDisk } = await import(
      '../../platform/setup/instance-initialized-marker.js'
    );
    markInstanceInitializedOnDisk();
    await bootstrapWarmInstance();
    if (!hostedSetup()) await createAdminFromEnv();
    await applySmtpEnvToInstanceIfEmpty();
    console.log('[setup] Instance initialized — warm bootstrap complete');
    return;
  }

  const envAdmin = hostedSetup() ? null : readEnvAdmin();
  if (envAdmin) {
    console.log('[setup] Running automated setup from environment variables...');
    await bootstrapColdInstance(envAdmin);
    await createAdminFromEnv();
    await applySmtpEnvToInstanceIfEmpty();
    console.log('[setup] Automated setup complete');
    return;
  }

  await ensureInstallBootstrapToken();
  console.log('[setup] Instance not initialized — complete setup in the UI');
}

export async function startServer(): Promise<void> {
  const app = express();
  const port = Number(process.env.PORT || 4000);

  try {
    initJwtSecret();
  } catch (e) {
    if (e instanceof WeakJwtSecretError) {
      console.error(e.message);
      process.exit(1);
    }
    throw e;
  }

  registerPdfGeneratorShutdown();
  initializeStorage();

  app.use(express.json({ limit: expressJsonBodyLimitBytes() }));
  app.use(cors({ origin: resolveCorsOrigin(process.env), credentials: true }));

  registerModules(app);

  await runStartupInitialization();
  startCheckListener();
  startPortalIngress();

  const { createHttpServerWithApp, attachWhiteboardWebSocket } = await import(
    '../../domains/whiteboards/realtime/whiteboard-ws.handler.js'
  );
  const httpServer = createHttpServerWithApp(app);
  attachWhiteboardWebSocket(httpServer);

  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`✅ NoGy core listening on ${port}`);
    // NG-734-P10: optional local diagnostics (NOGY_PERF_DIAG=1)
    void import('../../platform/diagnostics/perf-diag.js').then((m) => {
      m.startPerfDiagIfEnabled();
    });
    // NG-734: optional create-TX spans (local QA). Lean/B2 remain off after P9 restore.
    void import('../../domains/activities/services/activity-create-tx-timing.js').then((m) => {
      console.log(
        `[create-tx] spans=${m.isCreateTxSpansEnabled()} lean=${m.isCreateLeanTxEnabled()} ` +
          `keyB2=0 (P9 B1 restore; callback end ≠ COMMIT)`,
      );
      if (m.isCreateTxSpansEnabled()) {
        process.on('SIGUSR1', () => {
          m.flushCreateTxSpanSummary('SIGUSR1');
        });
      }
    });
  });
}
