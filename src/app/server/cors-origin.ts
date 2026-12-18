import type { CorsOptions } from 'cors';

/** One hostname label under the Figma Make preview proxy. */
const FIGMA_MAKE_PREVIEW_ORIGIN = /^https:\/\/[a-z0-9-]+\.makeproxy-c\.figma\.site$/;

export function isFigmaMakePreviewOrigin(origin: string): boolean {
  return FIGMA_MAKE_PREVIEW_ORIGIN.test(origin.toLowerCase());
}

export function figmaMakeCorsEnabled(env: NodeJS.ProcessEnv): boolean {
  return env.CORS_ALLOW_FIGMA_MAKE === 'true';
}

/**
 * Default is the single CORS_ORIGIN string.
 * When CORS_ALLOW_FIGMA_MAKE=true, also reflect a Figma Make preview origin.
 * credentials stay on, so the matched origin is echoed and `*` is never used.
 */
export function resolveCorsOrigin(env: NodeJS.ProcessEnv): CorsOptions['origin'] {
  const primary = env.CORS_ORIGIN;
  if (!figmaMakeCorsEnabled(env)) return primary;

  return (origin, callback) => {
    if (!origin || origin === primary) {
      callback(null, true);
      return;
    }
    callback(null, isFigmaMakePreviewOrigin(origin));
  };
}
