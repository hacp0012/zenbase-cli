import type { GlobalCliFlags } from '../types.js';
import { getSession, normalizeEndpoint, readGlobalConfig } from '../core/config-store.js';
import { readProjectConfig } from '../core/project-config.js';
import { ansi, logInfo, logSuccess, logWarn } from '../core/ui.js';

export interface BenchCommandOptions extends GlobalCliFlags {
    path?: string;
    requests?: number;
    concurrency?: number;
}

export interface BenchReport {
    targetUrl: string;
    requests: number;
    concurrency: number;
    succeeded: number;
    failed: number;
    statusCodes: Record<string, number>;
    totalDurationMs: number;
    requestsPerSec: number;
    latencyMs: {
        min: number;
        avg: number;
        p50: number;
        p95: number;
        p99: number;
        max: number;
        jitter: number;
    };
    verdict: 'fast' | 'moderate' | 'slow';
}

const MAX_REQUESTS = 200;
const MAX_CONCURRENCY = 20;

export async function runBenchCommand(options: BenchCommandOptions): Promise<BenchReport> {
    const projectConfig = readProjectConfig(options.cwd);
    const session = getSession(options.profile, options.endpoint);
    const globalCfg = readGlobalConfig();

    const baseEndpoint = normalizeEndpoint(
        options.endpoint ??
            projectConfig?.endpoint ??
            session?.endpoint ??
            globalCfg.defaultEndpoint,
    );

    const rawPath = options.path && options.path.trim() !== '' ? options.path.trim() : '/up';
    const normalizedPath = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
    const targetUrl = `${baseEndpoint}${normalizedPath}`;

    const totalRequests = Math.max(1, Math.min(MAX_REQUESTS, options.requests ?? 20));
    const concurrency = Math.max(
        1,
        Math.min(MAX_CONCURRENCY, Math.min(totalRequests, options.concurrency ?? 4)),
    );

    const quiet = options.quiet || options.json;
    logInfo(
        `Benchmarking ${ansi.cyan(targetUrl)} (${totalRequests} requests, concurrency ${concurrency})...`,
        quiet,
    );

    const latencies: number[] = [];
    const statusCodes: Record<string, number> = {};
    let succeeded = 0;
    let failed = 0;
    let cursor = 0;

    const suiteStart = performance.now();

    const worker = async (): Promise<void> => {
        while (true) {
            const idx = cursor;
            cursor += 1;
            if (idx >= totalRequests) {
                return;
            }

            const t0 = performance.now();
            try {
                const res = await fetch(targetUrl, {
                    method: 'GET',
                    headers: { Accept: 'application/json, text/plain, */*' },
                    cache: 'no-store',
                });
                await res.arrayBuffer();
                const elapsed = performance.now() - t0;
                latencies.push(elapsed);

                const codeKey = String(res.status);
                statusCodes[codeKey] = (statusCodes[codeKey] ?? 0) + 1;
                if (res.ok) {
                    succeeded += 1;
                } else {
                    failed += 1;
                }
            } catch {
                const elapsed = performance.now() - t0;
                latencies.push(elapsed);
                statusCodes.network_error = (statusCodes.network_error ?? 0) + 1;
                failed += 1;
            }
        }
    };

    await Promise.all(Array.from({ length: concurrency }, () => worker()));

    const totalDurationMs = Number((performance.now() - suiteStart).toFixed(1));
    const sorted = [...latencies].sort((a, b) => a - b);
    const count = sorted.length;

    const avg =
        count > 0
            ? latencies.reduce((sum, val) => sum + val, 0) / count
            : 0;
    const jitter =
        count > 0
            ? latencies.reduce((sum, val) => sum + Math.abs(val - avg), 0) / count
            : 0;

    const p50 = sorted[Math.floor((count - 1) * 0.5)] ?? 0;
    const p95 = sorted[Math.floor((count - 1) * 0.95)] ?? 0;
    const p99 = sorted[Math.floor((count - 1) * 0.99)] ?? 0;
    const min = sorted[0] ?? 0;
    const max = sorted[count - 1] ?? 0;
    const requestsPerSec = Number(
        (totalRequests / Math.max(0.001, totalDurationMs / 1000)).toFixed(1),
    );

    const verdict: BenchReport['verdict'] =
        failed > totalRequests * 0.05 || p95 > 400
            ? 'slow'
            : p95 > 150
              ? 'moderate'
              : 'fast';

    const report: BenchReport = {
        targetUrl,
        requests: totalRequests,
        concurrency,
        succeeded,
        failed,
        statusCodes,
        totalDurationMs,
        requestsPerSec,
        latencyMs: {
            min: Number(min.toFixed(1)),
            avg: Number(avg.toFixed(1)),
            p50: Number(p50.toFixed(1)),
            p95: Number(p95.toFixed(1)),
            p99: Number(p99.toFixed(1)),
            max: Number(max.toFixed(1)),
            jitter: Number(jitter.toFixed(1)),
        },
        verdict,
    };

    if (options.json) {
        console.log(JSON.stringify(report, null, 2));
        return report;
    }

    const verdictLabel =
        verdict === 'fast'
            ? ansi.emerald('FAST')
            : verdict === 'moderate'
              ? ansi.yellow('MODERATE')
              : ansi.red('SLOW');

    logSuccess(
        `Completed ${succeeded}/${totalRequests} OK in ${totalDurationMs} ms (${requestsPerSec} req/s) — Verdict: ${verdictLabel}`,
        quiet,
    );
    logInfo(
        `Latency: min ${report.latencyMs.min} ms · P50 ${report.latencyMs.p50} ms · P95 ${report.latencyMs.p95} ms · P99 ${report.latencyMs.p99} ms · jitter ${report.latencyMs.jitter} ms`,
        quiet,
    );

    if (failed > 0) {
        logWarn(
            `${failed} request(s) returned non-2xx or network errors (${JSON.stringify(statusCodes)}).`,
            quiet,
        );
    }

    return report;
}
