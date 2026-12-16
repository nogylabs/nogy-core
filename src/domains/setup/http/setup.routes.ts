import { Router } from 'express';
import { persistDatabaseConfig, type PersistedDatabaseConfig } from '../../../platform/setup/application-config.js';
import {
  isBootstrapRunning,
  startBootstrapColdInstanceAsync,
} from '../../../platform/setup/bootstrap-runner.js';
import { testDatabaseConnection } from '../../../platform/setup/prisma-for-url.js';
import {
  runPrismaMigrateDeployWithRetry,
} from '../../../platform/setup/run-migrations.js';
import { resetPrismaClient } from '../../../platform/persistence/prisma.js';
import {
  attachAuthorisedOperations,
  clearRecoveryMode,
  getSetupStatus,
  setRecoveryMode,
} from '../../../platform/setup/setup-status.service.js';
import { getSetupStatusLite } from '../../../platform/setup/setup-status-lite.js';
import { SETUP_BOOTSTRAP_PHASE_LABELS } from '../../../platform/setup/setup-lifecycle.js';
import { hostedSetup, lockSetup, redeemSetupCode } from '../../../platform/setup/install-bootstrap-token-store.js';
import {
  createSetupSession,
  isValidSetupSession,
  readSetupSessionFromRequest,
} from '../../../platform/setup/setup-session.js';

const router = Router();

function requireSetupSession(req: { header(name: string): string | undefined }, res: {
  status(code: number): { json(body: unknown): void };
}): boolean {
  const sessionId = readSetupSessionFromRequest(req);
  if (!isValidSetupSession(sessionId)) {
    res.status(401).json({
      success: false,
      message: 'Installation authorization required. Enter a valid installation token.',
    });
    return false;
  }
  return true;
}

function statusBody(status: Awaited<ReturnType<typeof getSetupStatus>>, authorised: boolean) {
  const base = authorised ? attachAuthorisedOperations(status) : status;
  return {
    ...base,
    phaseLabels: SETUP_BOOTSTRAP_PHASE_LABELS,
  };
}

/** NG-510 — bootstrap gate only (SetupGate); lite DB read. No detailed operations. */
router.get('/status-lite', async (_req, res) => {
  try {
    const status = await getSetupStatusLite();
    res.json({
      state: status.state,
      setupCompleted: status.setupCompleted,
      databaseConfigured: status.databaseConfigured,
      bootstrapPhase: null,
      message: status.message,
      loginEnabled: status.loginEnabled,
      setupInProgress: status.setupInProgress === true,
      instanceInitialized: status.instanceInitialized === true,
      errorCode: status.errorCode ?? null,
      phaseLabels: SETUP_BOOTSTRAP_PHASE_LABELS,
    });
  } catch (e) {
    res.status(500).json({
      state: 'RECOVERY_MODE',
      message: e instanceof Error ? e.message : 'Failed to read setup status',
      loginEnabled: false,
      setupInProgress: false,
      instanceInitialized: false,
      errorCode: null,
    });
  }
});

/** Setup wizard — full lifecycle; operations[] only with valid setup session. */
router.get('/status', async (req, res) => {
  try {
    const status = await getSetupStatus();
    const authorised = isValidSetupSession(readSetupSessionFromRequest(req));
    res.json(statusBody(status, authorised));
  } catch (e) {
    res.status(500).json({
      state: 'RECOVERY_MODE',
      message: e instanceof Error ? e.message : 'Failed to read setup status',
      loginEnabled: false,
      setupInProgress: false,
    });
  }
});

/** Validate installation token → short-lived setup session (NG-734). */
router.post('/authorize', async (req, res) => {
  try {
    const token = (req.body as { token?: string })?.token?.trim();
    if (!token) {
      return res.status(400).json({ success: false, message: 'Installation token is required' });
    }

    const status = await getSetupStatus();
    if (status.setupCompleted || status.loginEnabled) {
      return res.status(400).json({ success: false, message: 'Instance is already initialized' });
    }

    if (hostedSetup() && status.state !== 'ADMIN_REQUIRED') return res.sendStatus(409);
    const ok = await redeemSetupCode(token);
    if (!ok) {
      return res.status(401).json({
        success: false,
        message: 'Invalid or expired installation token',
      });
    }

    const session = createSetupSession(ok);
    return res.json({
      success: true,
      sessionId: session.sessionId,
      expiresAt: session.expiresAt,
      status: statusBody(status, true),
    });
  } catch (e) {
    return res.status(500).json({
      success: false,
      message: e instanceof Error ? e.message : 'Authorization failed',
    });
  }
});

router.use(['/database', '/test-database'], (_req, res, next) => {
  if (hostedSetup()) { res.sendStatus(403); return; }
  next();
});

router.post('/test-database', async (req, res) => {
  try {
    const body = req.body as {
      databaseUrl?: string;
      host?: string;
      port?: number;
      database?: string;
      username?: string;
      password?: string;
    };

    let url = body.databaseUrl?.trim();
    if (!url) {
      const host = body.host?.trim();
      const database = body.database?.trim();
      const username = body.username?.trim();
      const password = body.password ?? '';
      const port = Number(body.port || 5432);
      if (!host || !database || !username) {
        return res.status(400).json({ success: false, message: 'Missing database connection fields' });
      }
      const cfg: PersistedDatabaseConfig = { host, port, database, username, password };
      const { buildDatabaseUrl } = await import('../../../platform/setup/application-config.js');
      url = buildDatabaseUrl(cfg);
    }

    await testDatabaseConnection(url);
    return res.json({ success: true, message: 'Connection successful' });
  } catch (e) {
    return res.status(400).json({
      success: false,
      message: e instanceof Error ? e.message : 'Connection failed',
    });
  }
});

router.post('/database', async (req, res) => {
  if (!requireSetupSession(req, res)) return;
  try {
    const body = req.body as {
      databaseUrl?: string;
      host?: string;
      port?: number;
      database?: string;
      username?: string;
      password?: string;
    };

    let databaseUrl = body.databaseUrl?.trim();
    let database: PersistedDatabaseConfig | undefined;
    if (!databaseUrl) {
      const host = body.host?.trim();
      const dbName = body.database?.trim();
      const username = body.username?.trim();
      const password = body.password ?? '';
      const port = Number(body.port || 5432);
      if (!host || !dbName || !username) {
        return res.status(400).json({ success: false, message: 'Missing database connection fields' });
      }
      database = { host, port, database: dbName, username, password };
    }

    databaseUrl = persistDatabaseConfig({ databaseUrl, database });
    await testDatabaseConnection(databaseUrl);

    await resetPrismaClient();
    clearRecoveryMode();
    await runPrismaMigrateDeployWithRetry(databaseUrl);

    const status = await getSetupStatus();
    if (status.state === 'RECOVERY_MODE' || status.state === 'DB_INVALID') {
      return res.status(500).json({
        success: false,
        message: status.message || 'Database configured but setup status is not ready',
        status: statusBody(status, true),
      });
    }
    return res.json({
      success: true,
      databaseUrlConfigured: true,
      status: statusBody(status, true),
    });
  } catch (e) {
    setRecoveryMode(true, e instanceof Error ? e.message : 'Database setup failed');
    return res.status(500).json({
      success: false,
      message: e instanceof Error ? e.message : 'Failed to save database configuration',
    });
  }
});

router.post('/bootstrap', async (req, res) => {
  if (!requireSetupSession(req, res)) return;
  try {
    const status = await getSetupStatus();
    if (status.setupCompleted) {
      return res.json({ success: true, status: statusBody(status, true) });
    }
    if (status.state === 'DB_REQUIRED' || status.state === 'DB_INVALID') {
      return res.status(400).json({
        success: false,
        message: 'Configure database first',
        status: statusBody(status, true),
      });
    }

    const url = (await import('../../../platform/setup/application-config.js')).getEffectiveDatabaseUrl();
    if (!url) {
      return res.status(400).json({ success: false, message: 'Configure database first' });
    }
    await runPrismaMigrateDeployWithRetry(url);
    const after = await getSetupStatus();
    return res.json({ success: true, status: statusBody(after, true) });
  } catch (e) {
    setRecoveryMode(true, e instanceof Error ? e.message : 'Bootstrap failed');
    return res.status(500).json({
      success: false,
      message: e instanceof Error ? e.message : 'Bootstrap failed',
    });
  }
});

router.post('/admin', async (req, res) => {
  if (!requireSetupSession(req, res)) return;
  let release: (() => void) | undefined;
  if (hostedSetup()) {
    try { release = lockSetup(); } catch { return res.sendStatus(409); }
  }
  try {
    if (!requireSetupSession(req, res)) return;
    const { email, password, fullName } = req.body as {
      email?: string;
      password?: string;
      fullName?: string;
    };

    if (!email?.trim() || !password || !fullName?.trim()) {
      return res.status(400).json({ success: false, message: 'fullName, email, and password are required' });
    }
    const emailNormalized = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailNormalized)) {
      return res.status(400).json({ success: false, message: 'A valid email address is required' });
    }
    if (password.length < 8) {
      return res.status(400).json({ success: false, message: 'Password must be at least 8 characters' });
    }

    const status = await getSetupStatus();
    if (status.setupCompleted) {
      return res.status(400).json({ success: false, message: 'Instance is already initialized' });
    }
    if (status.state === 'DB_REQUIRED' || status.state === 'DB_INVALID') {
      return res.status(400).json({
        success: false,
        message: 'Configure database first',
        status: statusBody(status, true),
      });
    }
    if (status.state === 'RECOVERY_MODE' && !isBootstrapRunning()) {
      return res.status(400).json({
        success: false,
        message: status.message || 'Resolve setup recovery before creating administrator',
        status: statusBody(status, true),
      });
    }

    if (isBootstrapRunning() || status.state === 'BOOTSTRAPPING') {
      return res.status(202).json({
        success: true,
        alreadyRunning: true,
        status: statusBody(await getSetupStatus(), true),
      });
    }

    clearRecoveryMode();
    await resetPrismaClient();
    const databaseUrl = (await import('../../../platform/setup/application-config.js')).getEffectiveDatabaseUrl();
    if (!databaseUrl) {
      return res.status(400).json({ success: false, message: 'Configure database first' });
    }
    await runPrismaMigrateDeployWithRetry(databaseUrl);

    if (!requireSetupSession(req, res)) return;
    const { started, alreadyRunning } = startBootstrapColdInstanceAsync({
      email: emailNormalized,
      password,
      fullName: fullName.trim(),
    }, undefined, release);
    if (started) release = undefined;

    // Let the background task set BOOTSTRAPPING before first poll
    await new Promise((r) => setTimeout(r, 50));
    const runningStatus = await getSetupStatus();

    return res.status(202).json({
      success: true,
      started,
      alreadyRunning,
      status: statusBody(runningStatus, true),
    });
  } catch (e) {
    setRecoveryMode(true, e instanceof Error ? e.message : 'Admin setup failed');
    return res.status(500).json({
      success: false,
      message: e instanceof Error ? e.message : 'Failed to create administrator',
    });
  } finally { release?.(); }
});

export default router;
