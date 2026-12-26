// Oda kayıt defteri: 4 haneli kod üretimi ve hareketsiz odaların temizlenmesi.
import { ROOM_IDLE_TTL_MS } from '../config.js';
import type { QuestionBank, Rng } from './questionBank.js';
import { Room, realClock, type Clock, type RoomSink } from './room.js';
import { GAME_TIMINGS, type GameTimings } from '../config.js';
import { nullStats, type StatsSink } from './stats.js';

/** Bir host aynı anda en fazla bu kadar oda açık tutabilir. */
export const MAX_ROOMS_PER_HOST = 3;

export class RoomManager {
  private rooms = new Map<string, Room>();

  constructor(
    private bank: QuestionBank,
    private makeSink: (code: string) => RoomSink,
    private clock: Clock = realClock,
    private timings: GameTimings = GAME_TIMINGS,
    private rng: Rng = Math.random,
    private onDispose: (code: string) => void = () => {},
    private stats: StatsSink = nullStats,
    private history: (host: string) => ReadonlyMap<string, string> = () => new Map(),
    private finalMemory?: (host: string) => { get: () => readonly string[]; set: (ids: string[]) => void },
  ) {}

  create(hostKey?: string): Room {
    // Aynı host'un boş (oyuncusuz) lobi odaları yeni oda açılınca kapanır: kod havuzu tek host'la tükenmesin
    if (hostKey) {
      for (const [c, r] of this.rooms) {
        if (r.hostKey === hostKey && r.phase === 'lobby' && r.playerCount === 0) {
          r.dispose();
          this.rooms.delete(c);
          this.onDispose(c);
        }
      }
      const own = [...this.rooms.values()].filter((r) => r.hostKey === hostKey).length;
      if (own >= MAX_ROOMS_PER_HOST) throw new Error('Bu host için çok fazla açık oda var');
    }
    let code = '';
    for (let i = 0; i < 1000; i++) {
      const c = String(1000 + Math.floor(this.rng() * 9000));
      if (!this.rooms.has(c)) {
        code = c;
        break;
      }
    }
    if (!code) throw new Error('Boş oda kodu bulunamadı');
    const room = new Room(code, this.bank, this.makeSink(code), this.clock, this.timings, this.rng, this.stats, hostKey, () => hostKey ? this.history(hostKey) : new Map(), hostKey && this.finalMemory ? this.finalMemory(hostKey) : undefined);
    this.rooms.set(code, room);
    return room;
  }

  get(code: unknown): Room | undefined {
    if (typeof code !== 'string') return undefined;
    return this.rooms.get(code.trim());
  }

  get size(): number {
    return this.rooms.size;
  }

  /** ttl boyunca hiç etkinlik görmeyen odaları kapatır; kapatılan kodları döndürür. */
  sweep(ttlMs = ROOM_IDLE_TTL_MS): string[] {
    const now = this.clock.now();
    const closed: string[] = [];
    for (const [code, room] of this.rooms) {
      // Sıralama da süresiz beklese, ttl boyunca etkinlik yoksa oda kapanır (host gitmiş demektir)
      if (now - room.lastActivity > ttlMs) {
        room.dispose();
        this.rooms.delete(code);
        this.onDispose(code);
        closed.push(code);
      }
    }
    return closed;
  }

  disposeAll(): void {
    for (const room of this.rooms.values()) room.dispose();
    this.rooms.clear();
  }
}
