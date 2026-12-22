import { test } from 'node:test';
import assert from 'node:assert/strict';
import { helpAddress } from './help-centre-address.js';

test('the hosted address needs an exact operator and admin match on an enabled installation', (t) => {
  const previous = process.env;
  t.after(() => { process.env = previous; });
  const staff = 'https://staff.example.test';
  const host = 'customers.example.test';
  process.env = { PORTAL_PATH_ORIGIN: staff, HELP_CENTRE_HOST: host };
  const policy = { enabled: true, reservedHosts: [] as string[], helpCentre: { customDomain: host } };
  const fallback = staff + '/help';
  assert.equal(helpAddress(policy).helpCentreUrl, fallback);
  process.env.HELP_CENTRE_CUSTOM_DOMAIN_ENABLED = 'true';
  assert.deepEqual(helpAddress(policy).address, { origin: 'https://' + host, prefix: '' });
  assert.equal(helpAddress({ ...policy, enabled: false }).helpCentreUrl, fallback);
  assert.equal(helpAddress({ ...policy, reservedHosts: [host] }).helpCentreUrl, fallback);
  for (const customDomain of [null, '', 'different.example.test']) {
    assert.equal(helpAddress({ ...policy, helpCentre: { customDomain } }).helpCentreUrl, fallback);
  }
  for (const invalid of ['staff.example.test', 'https://customers.example.test', '*.example.test', '127.0.0.1']) {
    process.env.HELP_CENTRE_HOST = invalid;
    assert.equal(helpAddress({ ...policy, helpCentre: { customDomain: invalid } }).allowedCustomDomain, null);
  }
  process.env.HELP_CENTRE_HOST = host;
  process.env.PORTAL_PATH_ORIGIN = 'http://localhost:8080';
  process.env.PORTAL_LOOPBACK_PREVIEWS = 'true';
  const local = helpAddress(policy);
  assert.equal(local.localPreview, true);
  assert.equal(local.helpCentreUrl, 'http://localhost:8080/help');
});
