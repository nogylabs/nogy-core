const WINDOW_MS = 10 * 60 * 1000;
const BURST_MS = 60 * 1000;
const WINDOW_LIMIT = 30;
const BURST_LIMIT = 5;
const hits = new Map<string, number[]>();

export class FormRateLimitError extends Error {
  readonly status = 429;
  constructor() {
    super('Too many requests. Try again later.');
    this.name = 'FormRateLimitError';
  }
}

export function recordFormAttempt(ip: string, formCode: string): void {
  const now = Date.now();
  const key = `${ip}:${formCode}`;
  const recent = (hits.get(key) ?? []).filter((stamp) => now - stamp < WINDOW_MS);
  recent.push(now);
  hits.set(key, recent);
  const burst = recent.filter((stamp) => now - stamp < BURST_MS).length;
  if (burst > BURST_LIMIT || recent.length > WINDOW_LIMIT) {
    throw new FormRateLimitError();
  }
}
