import { Router } from 'express';
import { persistDatabaseConfig, type PersistedDatabaseConfig } from '../../../platform/setup/application-config.js';
import { bootstrapColdInstance } from '../../../platform/setup/bootstrap-runner.js';
import { testDatabaseConnection } from '../../../platform/setup/prisma-for-url.js';
import {
  runPrismaMigrateDeployWithRetry,
} from '../../../platform/setup/run-migrations.js';
import { resetPrismaClient } from '../../../platform/persistence/prisma.js';
import {
  clearRecoveryMode,
  getSetupStatus,
  setRecoveryMode,
} from '../../../platform/setup/setup-status.service.js';
import { getSetupStatusLite } from '../../../platform/setup/setup-status-lite.js';
import { SETUP_BOOTSTRAP_PHASE_LABELS } from '../../../platform/setup/setup-lifecycle.js';

const router = Router();

/** NG-510 — bootstrap gate only (SetupGate); lite DB read. */
router.get('/status-lite', async (_req, res) => {
  try {
    const status = await getSetupStatusLite();
    res.json({
      ...status,
      phaseLabels: SETUP_BOOTSTRAP_PHASE_LABELS,
    });
  } catch (e) {
    res.status(500).json({
      state: 'RECOVERY_MODE',
      message: e instanceof Error ? e.message : 'Failed to read setup status',
      loginEnabled: false,
    });
  }
});

/** Setup wizard — full lifecycle (still lite InstanceSettings select). */
router.get('/status', async (_req, res) => {
  try {
    const status = await getSetupStatus();
    res.json({
      ...status,
      phaseLabels: SETUP_BOOTSTRAP_PHASE_LABELS,
    });
  } catch (e) {
    res.status(500).json({
      state: 'RECOVERY_MODE',
      message: e instanceof Error ? e.message : 'Failed to read setup status',
      loginEnabled: false,
    });
  }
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
        status,
      });
    }
    return res.json({ success: true, databaseUrlConfigured: true, status });
  } catch (e) {
    setRecoveryMode(true, e instanceof Error ? e.message : 'Database setup failed');
    return res.status(500).json({
      success: false,
      message: e instanceof Error ? e.message : 'Failed to save database configuration',
    });
  }
});

router.post('/bootstrap', async (_req, res) => {
  try {
    const status = await getSetupStatus();
    if (status.setupCompleted) {
      return res.json({ success: true, status });
    }
    if (status.state === 'DB_REQUIRED' || status.state === 'DB_INVALID') {
      return res.status(400).json({ success: false, message: 'Configure database first', status });
    }

    const url = (await import('../../../platform/setup/application-config.js')).getEffectiveDatabaseUrl();
    if (!url) {
      return res.status(400).json({ success: false, message: 'Configure database first' });
    }
    await runPrismaMigrateDeployWithRetry(url);
    const after = await getSetupStatus();
    return res.json({ success: true, status: after });
  } catch (e) {
    setRecoveryMode(true, e instanceof Error ? e.message : 'Bootstrap failed');
    return res.status(500).json({
      success: false,
      message: e instanceof Error ? e.message : 'Bootstrap failed',
    });
  }
});

router.post('/admin', async (req, res) => {
  try {
    const { email, password, fullName } = req.body as {
      email?: string;
      password?: string;
      fullName?: string;
    };

    if (!email?.trim() || !password || !fullName?.trim()) {
      return res.status(400).json({ success: false, message: 'fullName, email, and password are required' });
    }
    if (password.length < 8) {
      return res.status(400).json({ success: false, message: 'Password must be at least 8 characters' });
    }

    const status = await getSetupStatus();
    if (status.setupCompleted) {
      return res.status(400).json({ success: false, message: 'Instance is already initialized' });
    }
    if (status.state === 'DB_REQUIRED' || status.state === 'DB_INVALID') {
      return res.status(400).json({ success: false, message: 'Configure database first', status });
    }
    if (status.state === 'RECOVERY_MODE') {
      return res.status(400).json({
        success: false,
        message: status.message || 'Resolve setup recovery before creating administrator',
        status,
      });
    }

    clearRecoveryMode();
    await resetPrismaClient();
    const databaseUrl = (await import('../../../platform/setup/application-config.js')).getEffectiveDatabaseUrl();
    if (!databaseUrl) {
      return res.status(400).json({ success: false, message: 'Configure database first' });
    }
    await runPrismaMigrateDeployWithRetry(databaseUrl);
    await bootstrapColdInstance({
      email: email.trim(),
      password,
      fullName: fullName.trim(),
    });

    clearRecoveryMode();
    const finalStatus = await getSetupStatus();
    return res.json({ success: true, status: finalStatus });
  } catch (e) {
    setRecoveryMode(true, e instanceof Error ? e.message : 'Admin setup failed');
    return res.status(500).json({
      success: false,
      message: e instanceof Error ? e.message : 'Failed to create administrator',
    });
  }
});

export default router;
