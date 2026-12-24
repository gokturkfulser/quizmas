import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { dockerMetrics } from './docker-metrics.js';

/** Start samples at 1 Hz; Docker's non-streaming request can take over one second. */
export function stressMetrics(container: string, logPath: string) {
  mkdirSync(dirname(logPath), { recursive: true });
  const run = new Date().toISOString();
  const pending = new Set<Promise<void>>();
  const log = (data: object) => appendFileSync(logPath, JSON.stringify({ run, ...data }) + '\n');
  let samples = 0, sampleErrors = 0, peakMemoryMB = 0, peakCPUPercent = 0;
  const sample = () => {
    const at = new Date().toISOString();
    const p = dockerMetrics(container).then(({ memoryMB, cpuPercent }) => {
      samples++;
      peakMemoryMB = Math.max(peakMemoryMB, memoryMB);
      peakCPUPercent = Math.max(peakCPUPercent, cpuPercent);
      log({ type: 'sample', at, memoryMB, cpuPercent });
    }, error => {
      sampleErrors++;
      log({ type: 'sample-error', at, message: error instanceof Error ? error.message : 'Docker stats failed' });
    }).finally(() => pending.delete(p));
    pending.add(p);
  };
  sample();
  const timer = setInterval(sample, 1000);
  return async () => {
    clearInterval(timer);
    await Promise.all(pending);
    const peak = { scenario: 'stress-docker', container, samples, sampleErrors, peakMemoryMB, peakCPUPercent };
    log({ type: 'peak', ...peak });
    if (!samples || sampleErrors) process.exitCode = 1;
    console.log(JSON.stringify(peak));
  };
}
