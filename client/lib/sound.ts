// Küçük, sentezlenmiş ses efektleri (dosya yok). Yalnızca host ekranında, kapatılabilir.
import { MUTE_KEY, store } from './storage';

let ctx: AudioContext | null = null;
let muted = store.get<boolean>(MUTE_KEY) ?? false;
const listeners = new Set<(m: boolean) => void>();

function ac(): AudioContext | null {
  if (muted) return null;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

function tone(freq: number, start: number, dur: number, type: OscillatorType = 'sine', gain = 0.12) {
  const a = ac();
  if (!a) return;
  const t = a.currentTime + start;
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(gain, t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(a.destination);
  o.start(t);
  o.stop(t + dur + 0.05);
}

export const sfx = {
  tick: () => tone(880, 0, 0.12, 'triangle', 0.08),
  go: () => {
    tone(660, 0, 0.18, 'triangle', 0.1);
    tone(990, 0.08, 0.3, 'triangle', 0.1);
  },
  reveal: () => {
    // küçük çan akoru
    [784, 988, 1175, 1568].forEach((f, i) => tone(f, i * 0.05, 0.9, 'sine', 0.07));
  },
  last: () => tone(520, 0, 0.09, 'square', 0.04),
  fanfare: () => {
    [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.12, 0.5, 'triangle', 0.09));
    tone(1319, 0.5, 1.2, 'sine', 0.08);
  },
  /** Tarayıcı autoplay kuralı: ilk kullanıcı etkileşiminde çağır. */
  unlock: () => void ac(),
  get muted() {
    return muted;
  },
  setMuted(m: boolean) {
    muted = m;
    store.set(MUTE_KEY, m);
    listeners.forEach((l) => l(m));
  },
  subscribe(l: (m: boolean) => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};
