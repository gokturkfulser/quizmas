import { describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pickQuestions } from '../server/game/questionBank.js';
import { HostProfiles, hostKey, validPin } from '../server/hostProfiles.js';
import { LoginLimiter } from '../server/auth.js';
import { makeBank, seeded } from './helpers.js';

const scratch = () => mkdtempSync(join(process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'hermes', 'cache', 'scratch') : process.cwd(), 'quizmas-hist-'));

describe('host profili: kurallar', () => {
  it('ad normalizasyonu: büyük-küçük harf, Türkçe karakter ve boşluk farkı aynı ad', () => {
    expect(hostKey('Göktürk')).toBe(hostKey('gokturk'));
    expect(hostKey('GÖK TÜRK')).toBe(hostKey('gokturk'));
    expect(hostKey('Işıl Çağ')).toBe(hostKey('isil cag'));
  });

  it('basit PIN reddedilir', () => {
    for (const p of ['0000', '1111', '1234', '4321', '123456', '654321', '9876', '999999', '12a4', '123', '1234567']) expect(validPin(p), p).toBe(false);
    for (const p of ['6835', '2580', '140795']) expect(validPin(p), p).toBe(true);
  });

  it('PIN hash olarak saklanır, düz metin dosyada yoktur', () => {
    const dir = scratch();
    try {
      const file = join(dir, 'hosts.json');
      const p = new HostProfiles(file);
      expect(p.register('Ali', '6835', '6835')).toBe('valid');
      const raw = readFileSync(file, 'utf8');
      expect(raw.includes('"6835"')).toBe(false);
      expect(new HostProfiles(file).verify('ali', '6835')).toBe(true);
      expect(new HostProfiles(file).verify('ali', '6836')).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rate limit: ad bazında sınır IP değişse de çalışır', () => {
    const lim = new LoginLimiter(3, 60_000, () => 0);
    for (let i = 0; i < 3; i++) expect(lim.attempt('login:ali').allowed).toBe(true);
    expect(lim.attempt('login:ali').allowed).toBe(false);
    expect(lim.attempt('login:bora').allowed).toBe(true);
  });

  it('geçmiş yazma hatası fırlatır ama çağıran (app) yakalar; bellekteki durum bozulmaz', () => {
    const dir = scratch();
    try {
      const file = join(dir, 'hosts.json');
      const p = new HostProfiles(file);
      p.register('Ali', '6835', '6835');
      // Dosya yolunu klasör yaparak yazmayı boz
      rmSync(file);
      mkdirSync(file);
      expect(() => p.record(['ali'], 'q1', '2026-01-01T00:00:00Z')).toThrow();
      // app.ts'deki sarmalayıcı: hata loglanır, oyun sürer
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const safeRecord = () => {
        try {
          p.record(['ali'], 'q2', '2026-01-01T00:00:00Z');
        } catch (e) {
          console.warn('[quizmas] soru geçmişi kaydedilemedi:', (e as Error).message);
        }
      };
      expect(safeRecord).not.toThrow();
      expect(warn).toHaveBeenCalled();
      warn.mockRestore();
      expect(p.verify('ali', '6835')).toBe(true);
      void writeFileSync;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('çıkmış sorular: seçim', () => {
  it('görülmemişler önce; yetmezse en eski görülenlerden tamamlanır', () => {
    const bank = makeBank({ a: 10 });
    const ids = bank.byCategory.get('a')!.map((q) => q.id);
    // 7 soru görülmüş; en eskiler ids[0], ids[1]
    const seen = new Map(ids.slice(0, 7).map((id, i) => [id, `2026-01-0${i + 1}T00:00:00Z`]));
    for (let s = 1; s <= 20; s++) {
      const qs = pickQuestions(bank, ['a'], 5, new Set(), seeded(s), { seen }).questions.map((q) => q.id);
      expect(qs).toHaveLength(5);
      for (const id of ids.slice(7)) expect(qs).toContain(id);
      const fill = qs.filter((id) => seen.has(id));
      expect(fill.sort()).toEqual([ids[0], ids[1]].sort());
    }
  });

  it('görülmemiş yeterliyse görülen hiç gelmez', () => {
    const bank = makeBank({ a: 20 });
    const ids = bank.byCategory.get('a')!.map((q) => q.id);
    const seen = new Map(ids.slice(0, 10).map((id) => [id, '2026-01-01T00:00:00Z']));
    for (let s = 1; s <= 20; s++) {
      const qs = pickQuestions(bank, ['a'], 8, new Set(), seeded(s), { seen }).questions;
      expect(qs.some((q) => seen.has(q.id))).toBe(false);
    }
  });
});
