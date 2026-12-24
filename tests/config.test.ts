import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GAME_TIMINGS, loadConfig } from '../server/config.js';

describe('loadConfig', () => {
  it('production\'da şifre yoksa başlamaz', () => {
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/HOST_PASSWORD/);
  });
  it('HOST_PASSWORD env veya HOST_PASSWORD_FILE (Docker secret) okur', () => {
    expect(loadConfig({ NODE_ENV: 'production', HOST_PASSWORD: 'abc' }).hostPassword).toBe('abc');
    const f = join(mkdtempSync(join(tmpdir(), 'qm-')), 'pw');
    writeFileSync(f, 'gizli-sifre\n');
    expect(loadConfig({ NODE_ENV: 'production', HOST_PASSWORD_FILE: f }).hostPassword).toBe('gizli-sifre');
  });
  it('PORT, PUBLIC_URL ve SOCKET_TRANSPORTS', () => {
    const c = loadConfig({ HOST_PASSWORD: 'x', PORT: '8080', PUBLIC_URL: 'https://q.example.com/', SOCKET_TRANSPORTS: 'websocket,polling' });
    expect(c).toMatchObject({ port: 8080, publicUrl: 'https://q.example.com', transports: ['websocket', 'polling'] });
  });
});

describe('GAME_TIMINGS', () => {
  it('geri sayım ve reveal zamanlı, sıralama ve final adımları elle ilerler', () => {
    expect(GAME_TIMINGS).toEqual({ answerGraceMs: 400, countdownMs: 3000, goldenMs: 2000, revealMs: 5000 });
  });
});

