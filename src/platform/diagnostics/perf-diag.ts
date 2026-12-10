/**
 * NG-734-P10 — reversible local diagnostics.
 * Enable with NOGY_PERF_DIAG=1 (QA compose override). No-op otherwise.
 */
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { freemem, totalmem } from 'node:os';
import { envNogy } from '../env/nogy-env.js';

let started = false;

export function startPerfDiagIfEnabled(): void {
  const flag = envNogy(process.env, 'PERF_DIAG');
  const on = flag === '1' || flag === 'true';
  if (!on || started) return;
  started = true;

  const histogram = monitorEventLoopDelay({ resolution: 20 });
  histogram.enable();

  const intervalMs = Number(envNogy(process.env, 'PERF_DIAG_INTERVAL_MS') || 5000);
  console.log(
    `[perf-diag] enabled — event-loop delay + memory sample every ${intervalMs}ms`,
  );

  setInterval(() => {
    const elP50 = histogram.percentile(50) / 1e6;
    const elP95 = histogram.percentile(95) / 1e6;
    const elP99 = histogram.percentile(99) / 1e6;
    const elMax = histogram.max / 1e6;
    histogram.reset();

    const mem = process.memoryUsage();
    const hostFreeGiB = freemem() / 1024 ** 3;
    const hostTotalGiB = totalmem() / 1024 ** 3;

    console.log(
      `[perf-diag] t=${new Date().toISOString()} ` +
        `el_ms p50=${elP50.toFixed(2)} p95=${elP95.toFixed(2)} p99=${elP99.toFixed(2)} max=${elMax.toFixed(2)} ` +
        `rss_mb=${(mem.rss / 1024 ** 2).toFixed(1)} heap_mb=${(mem.heapUsed / 1024 ** 2).toFixed(1)} ` +
        `host_free_gib=${hostFreeGiB.toFixed(2)}/${hostTotalGiB.toFixed(1)} ` +
        `uptime_s=${(performance.now() / 1000).toFixed(0)}`,
    );
  }, intervalMs).unref();
}
