import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** Docker's non-streaming CLI reports working-set memory, excluding inactive file cache. */
export async function dockerMetrics(container: string) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(container)) throw new Error('Invalid container name');
  const { stdout } = await run('docker', ['stats', '--no-stream', '--format', '{{json .}}', container], { timeout: 12_000 });
  const { CPUPerc, MemUsage } = JSON.parse(stdout) as { CPUPerc: string; MemUsage: string };
  const mem = /^(\d+(?:\.\d+)?)\s*(B|KiB|MiB|GiB)\s*\//.exec(MemUsage);
  const cpu = /^(\d+(?:\.\d+)?)%$/.exec(CPUPerc);
  if (!mem || !cpu) throw new Error('Unexpected Docker stats units');
  const units: Record<string, number> = { B: 1, KiB: 1024, MiB: 1024 ** 2, GiB: 1024 ** 3 };
  return { cpuPercent: Number(cpu[1]), memoryMB: Number(mem[1]) * units[mem[2]!]! / 1_000_000 };
}
