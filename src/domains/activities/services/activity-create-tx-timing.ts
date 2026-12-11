/**
 * NG-734-P11 — reversible create-TX span aggregation.
 * Enable with NOGY_CREATE_TX_SPANS=1.
 *
 * Honesty: these are app-level proxies. Callback end ≠ confirmed COMMIT.
 * Do not treat post_allocate_to_callback_end as exact PG row-lock hold.
 */
import { performance } from 'node:perf_hooks';
import { envNogy } from '../../../platform/env/nogy-env.js';

export type CreateTxSpanName =
  | 'tx_callback_start_to_counter_start'
  | 'counter_update_wait_exec'
  | 'post_allocate_to_activity_create_done'
  | 'activity_to_custom_fields_done'
  | 'fields_to_events_outbox_done'
  | 'post_allocate_to_callback_end'
  | 'prisma_transaction_await'
  | 'callback_end_to_tx_await_end';

const samples = new Map<CreateTxSpanName, number[]>();
let enabledCache: boolean | null = null;
let flushTimer: NodeJS.Timeout | null = null;
let sampleCount = 0;

export function isCreateTxSpansEnabled(): boolean {
  if (enabledCache == null) {
    const flag = envNogy(process.env, 'CREATE_TX_SPANS');
    enabledCache = flag === '1' || flag === 'true';
  }
  return enabledCache;
}

/**
 * NG-734 restore: lean TX OFF by default (P9 in-TX include).
 * Set NOGY_CREATE_LEAN_TX=1 only for isolated experiments — do not use on shared/hosted.
 */
export function isCreateLeanTxEnabled(): boolean {
  const v = envNogy(process.env, 'CREATE_LEAN_TX');
  if (v === '1' || v === 'true') return true;
  return false;
}

export function nowMs(): number {
  return performance.now();
}

export function recordCreateTxSpan(name: CreateTxSpanName, durationMs: number): void {
  if (!isCreateTxSpansEnabled() || !Number.isFinite(durationMs) || durationMs < 0) return;
  let arr = samples.get(name);
  if (!arr) {
    arr = [];
    samples.set(name, arr);
  }
  arr.push(durationMs);
  sampleCount += 1;
  ensureFlushTimer();
  if (sampleCount > 0 && sampleCount % 200 === 0) {
    flushCreateTxSpanSummary('periodic');
  }
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

export function flushCreateTxSpanSummary(reason = 'manual'): Record<string, unknown> {
  const out: Record<string, unknown> = {
    reason,
    at: new Date().toISOString(),
    note:
      'App proxies only. post_allocate_to_callback_end is NOT exact PG row-lock hold. callback end ≠ COMMIT.',
    leanTx: isCreateLeanTxEnabled(),
    spans: {} as Record<string, unknown>,
  };
  const spans = out.spans as Record<string, unknown>;
  for (const [name, arr] of samples.entries()) {
    if (!arr.length) continue;
    const sorted = [...arr].sort((a, b) => a - b);
    spans[name] = {
      n: sorted.length,
      p50: Number(percentile(sorted, 50).toFixed(3)),
      p90: Number(percentile(sorted, 90).toFixed(3)),
      p95: Number(percentile(sorted, 95).toFixed(3)),
      p99: Number(percentile(sorted, 99).toFixed(3)),
      mean: Number((sorted.reduce((s, v) => s + v, 0) / sorted.length).toFixed(3)),
    };
  }
  if (isCreateTxSpansEnabled()) {
    console.log(`[create-tx-spans] ${JSON.stringify(out)}`);
  }
  return out;
}

export function resetCreateTxSpans(): void {
  samples.clear();
  sampleCount = 0;
}

function ensureFlushTimer(): void {
  if (flushTimer || !isCreateTxSpansEnabled()) return;
  const intervalMs = Number(envNogy(process.env, 'CREATE_TX_SPANS_FLUSH_MS') || 30000);
  flushTimer = setInterval(() => flushCreateTxSpanSummary('interval'), intervalMs);
  flushTimer.unref();
}

type PrismaTxRunner = {
  $transaction: <R>(fn: (tx: any) => Promise<R>) => Promise<R>;
};

/** Wrap prisma.$transaction and record prisma_transaction_await + callback_end delta. */
export async function timedPrismaTransaction<T>(
  prismaLike: PrismaTxRunner,
  callback: (tx: any) => Promise<T>,
): Promise<T> {
  if (!isCreateTxSpansEnabled()) {
    return prismaLike.$transaction(callback);
  }
  let callbackEndAt = 0;
  const txStart = nowMs();
  const result = await prismaLike.$transaction(async (tx: any) => {
    const out = await callback(tx);
    callbackEndAt = nowMs();
    return out;
  });
  const txEnd = nowMs();
  recordCreateTxSpan('prisma_transaction_await', txEnd - txStart);
  if (callbackEndAt > 0) {
    recordCreateTxSpan('callback_end_to_tx_await_end', txEnd - callbackEndAt);
  }
  return result;
}
