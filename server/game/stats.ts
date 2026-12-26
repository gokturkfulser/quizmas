// Soru istatistikleri: her gösterilen soru için /data/stats.jsonl'e bir satır.
// Yazma hatası oyunu ASLA bozmaz: yalnızca loglanır.
import { appendFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

export interface StatEntry {
  questionId: string;
  /** Soru gösterildiğinde odadaki oyuncu sayısı. */
  shown: number;
  /** Cevap veren oyuncu sayısı (zorluk ayarı için; eski kayıtlarda yok). */
  answered?: number;
  /** Doğru cevap sayısı. */
  correct: number;
  /** Cevap verenlerin ortalama cevap süresi (ms); kimse cevaplamadıysa null. */
  avgMs: number | null;
  /** Duvar saati (ISO 8601). */
  ts: string;
}

export interface StatsSink {
  record(entry: StatEntry): void;
}

export const nullStats: StatsSink = { record: () => {} };

/** JSONL dosyasına sırayla ekler (yazımlar birbirini ezmesin diye tek kuyruk). */
export class JsonlStats implements StatsSink {
  private queue: Promise<void> = Promise.resolve();
  private dirReady: Promise<unknown> | null = null;
  private lastErrorAt = 0;

  constructor(
    readonly file: string,
    private log: (msg: string) => void = (m) => console.warn(m),
  ) {}

  record(entry: StatEntry): void {
    const line = JSON.stringify(entry) + '\n';
    this.queue = this.queue
      .then(async () => {
        this.dirReady ??= mkdir(dirname(this.file), { recursive: true }).catch(() => {});
        await this.dirReady;
        await appendFile(this.file, line, 'utf8');
      })
      .catch((e: unknown) => {
        // Log taşmasın: en fazla 30 sn'de bir
        const now = Date.now();
        if (now - this.lastErrorAt > 30_000) {
          this.lastErrorAt = now;
          this.log(`[quizmas] istatistik yazılamadı (${this.file}): ${(e as Error).message}`);
        }
      });
  }

  /** Bekleyen yazımlar (testler ve kapanış için). */
  flush(): Promise<void> {
    return this.queue;
  }
}
