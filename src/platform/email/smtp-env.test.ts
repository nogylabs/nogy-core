import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { transportSecurity, instanceSmtpCredentialsEmpty, smtpConfigFromEnv } from './smtp-env.js';

const host = 'smtp.test.local';
const port = '465';
const username = 'mailer@test.local';
const password = 'test-password';

describe('smtpConfigFromEnv', () => {
  it('builds a secure transport when the Docker SMTP block is complete (NOGY_*)', () => {
    const config = smtpConfigFromEnv({
      NOGY_SMTP_ENABLED: 'true',
      NOGY_SMTP_HOST: host,
      NOGY_SMTP_PORT: port,
      NOGY_SMTP_USERNAME: username,
      NOGY_SMTP_PASSWORD: password,
    });
    assert.equal(config?.host, host);
    assert.equal(config?.port, Number(port));
    assert.equal(config?.secure, true);
    assert.equal(config?.username, username);
    assert.equal(config?.fromEmail, username);
    assert.equal(config?.password, password);
  });

  it('falls back to legacy NOGIRA_* when NOGY_* is unset', () => {
    const config = smtpConfigFromEnv({
      NOGIRA_SMTP_ENABLED: 'true',
      NOGIRA_SMTP_HOST: host,
      NOGIRA_SMTP_PORT: port,
      NOGIRA_SMTP_USERNAME: username,
      NOGIRA_SMTP_PASSWORD: password,
    });
    assert.equal(config?.host, host);
    assert.equal(config?.password, password);
  });

  it('accepts the shared SMTP_PASS name when NOGY_SMTP_PASSWORD is absent', () => {
    const config = smtpConfigFromEnv({
      NOGY_SMTP_HOST: host,
      NOGY_SMTP_PORT: port,
      NOGY_SMTP_USER: username,
      SMTP_PASS: password,
    });
    assert.equal(config?.password, password);
    assert.equal(config?.username, username);
  });

  it('returns null when disabled or incomplete', () => {
    assert.equal(
      smtpConfigFromEnv({
        NOGY_SMTP_ENABLED: 'false',
        NOGY_SMTP_HOST: host,
        NOGY_SMTP_PORT: port,
        NOGY_SMTP_USERNAME: username,
        NOGY_SMTP_PASSWORD: password,
      }),
      null,
    );
    assert.equal(
      smtpConfigFromEnv({
        NOGY_SMTP_HOST: host,
        NOGY_SMTP_PORT: port,
        NOGY_SMTP_USERNAME: username,
      }),
      null,
    );
  });
});

describe('instanceSmtpCredentialsEmpty', () => {
  it('is empty only when host, username, and password are all blank', () => {
    assert.equal(instanceSmtpCredentialsEmpty(null), false);
    assert.equal(
      instanceSmtpCredentialsEmpty({ smtpHost: null, smtpUsername: '  ', smtpPassword: '' }),
      true,
    );
    assert.equal(
      instanceSmtpCredentialsEmpty({ smtpHost: host, smtpUsername: null, smtpPassword: null }),
      false,
    );
    assert.equal(
      instanceSmtpCredentialsEmpty({ smtpHost: null, smtpUsername: 'user', smtpPassword: null }),
      false,
    );
    assert.equal(
      instanceSmtpCredentialsEmpty({ smtpHost: null, smtpUsername: null, smtpPassword: 'saved' }),
      false,
    );
  });
});

describe('hosted SMTP', () => {
  const config = {
    NOGY_SMTP_MANAGED: 'true', NOGY_SMTP_ENABLED: 'true',
    NOGY_SMTP_HOST: 'email-smtp.eu-west-2.amazonaws.com', NOGY_SMTP_PORT: '2587',
    NOGY_SMTP_USERNAME: 'fixture', NOGY_SMTP_PASSWORD: 'fixture',
    NOGY_SMTP_FROM_EMAIL: 'acme@nogy.app', NOGY_SMTP_FROM_NAME: 'Acme via NoGy',
    NOGY_SMTP_SECURE: 'false', FRONTEND_URL: 'https://acme.nogy.app',
  };
  it('resolves without reading or copying any database credentials', async () => {
    const original = process.env;
    try {
      process.env = { ...original, ...config };
      const { resolveEffectiveSmtp } = await import('./email.service.js');
      const startup = await import('./apply-smtp-env-to-instance.js');
      assert.equal(await startup.applySmtpEnvToInstanceIfEmpty(), 'skipped-env');
      assert.equal((await resolveEffectiveSmtp())?.fromEmail, 'acme@nogy.app');
      delete process.env.NOGY_SMTP_PASSWORD;
      assert.equal(await resolveEffectiveSmtp(), null);
    } finally {
      process.env = original;
    }
  });
  it('requires authenticated STARTTLS and the assigned sender', () => {
    assert.equal(smtpConfigFromEnv(config)?.fromEmail, 'acme@nogy.app');
    assert.equal(transportSecurity(config).requireTLS, true);
    assert.deepEqual(transportSecurity({}), {});
    for (const key of Object.keys(config).filter(k => k !== 'NOGY_SMTP_MANAGED')) {
      assert.equal(smtpConfigFromEnv({ ...config, [key]: '', SMTP_PASS: 'legacy' }), null, key);
    }
    for (const override of [
      { NOGY_SMTP_HOST: 'other.invalid' }, { NOGY_SMTP_FROM_EMAIL: 'other@nogy.app' },
      { NOGY_SMTP_SECURE: 'true' }, { NOGY_SMTP_PORT: '587' }, { NOGY_SMTP_ENABLED: 'false' },
    ]) assert.equal(smtpConfigFromEnv({ ...config, ...override }), null);
  });
});
