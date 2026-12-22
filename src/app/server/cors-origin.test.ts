import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { figmaMakeCorsEnabled, isFigmaMakePreviewOrigin, resolveCorsOrigin } from './cors-origin.js';

function decide(env: NodeJS.ProcessEnv, origin: string | undefined): Promise<boolean | string | RegExp | (boolean | string | RegExp)[]> {
  const option = resolveCorsOrigin(env);
  if (typeof option !== 'function') {
    return Promise.resolve(option === origin || (!origin && option == null));
  }
  return new Promise((resolve, reject) => {
    option(origin, (err, allowed) => {
      if (err) reject(err);
      else resolve(allowed ?? false);
    });
  });
}

describe('figma make cors', () => {
  it('stays off unless the flag is the string true', () => {
    assert.equal(figmaMakeCorsEnabled({}), false);
    assert.equal(figmaMakeCorsEnabled({ CORS_ALLOW_FIGMA_MAKE: 'false' }), false);
    assert.equal(figmaMakeCorsEnabled({ CORS_ALLOW_FIGMA_MAKE: 'true' }), true);
  });

  it('accepts one Make preview label and rejects lookalikes', () => {
    assert.equal(isFigmaMakePreviewOrigin('https://preview-1.makeproxy-c.figma.site'), true);
    assert.equal(isFigmaMakePreviewOrigin('https://AbC-9.makeproxy-c.figma.site'), true);
    assert.equal(isFigmaMakePreviewOrigin('http://preview.makeproxy-c.figma.site'), false);
    assert.equal(isFigmaMakePreviewOrigin('https://makeproxy-c.figma.site'), false);
    assert.equal(isFigmaMakePreviewOrigin('https://a.b.makeproxy-c.figma.site'), false);
    assert.equal(isFigmaMakePreviewOrigin('https://preview.makeproxy-c.figma.site.evil'), false);
    assert.equal(isFigmaMakePreviewOrigin('https://evil.example'), false);
  });

  it('keeps a single origin when the flag is unset', () => {
    assert.equal(resolveCorsOrigin({ CORS_ORIGIN: 'https://dev.nogy.cloud' }), 'https://dev.nogy.cloud');
  });

  it('allows the site origin and a Make preview when the flag is on', async () => {
    const env = { CORS_ORIGIN: 'https://dev.nogy.cloud', CORS_ALLOW_FIGMA_MAKE: 'true' };
    assert.equal(await decide(env, undefined), true);
    assert.equal(await decide(env, 'https://dev.nogy.cloud'), true);
    assert.equal(await decide(env, 'https://preview.makeproxy-c.figma.site'), true);
    assert.equal(await decide(env, 'https://evil.example'), false);
  });
});
