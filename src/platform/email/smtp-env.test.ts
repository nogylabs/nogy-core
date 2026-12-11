import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { instanceSmtpCredentialsEmpty, smtpConfigFromEnv } from './smtp-env.js';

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
