// İki canvas, tek requestAnimationFrame döngüsü: kar içeriğin ALTINDA, confetti ÜSTÜNDE; ikisi aynı karede çizilir.
// Sekme görünmezken döngü durur; mobilde parçacık sayısı düşer; reduced-motion'da hiç çalışmaz.

const CONFETTI_COLORS = ['#f2d27a', '#e5b94f', '#f8e7b0', '#e3e8f5', '#f0506e', '#4c7dff', '#22b07d', '#ffffff'];

interface Flake {
  x: number;
  y: number;
  r: number;
  vy: number;
  sway: number;
  phase: number;
  a: number;
}
interface Bit {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vr: number;
  size: number;
  color: string;
  shape: number;
  flip: number;
}

class Fx {
  private back: HTMLCanvasElement | null = null;
  private front: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null; // kar
  private fctx: CanvasRenderingContext2D | null = null; // confetti
  private w = 0;
  private h = 0;
  private dpr = 1;
  private raf = 0;
  private last = 0;
  private flakes: Flake[] = [];
  private snowDensity = 0;
  private bits: Bit[] = [];
  private burstStart = 0;
  private reduced = false;
  private frontDirty = false;

  get mobile() {
    return this.w < 640;
  }

  mount(back: HTMLCanvasElement, front: HTMLCanvasElement) {
    this.back = back;
    this.front = front;
    this.ctx = back.getContext('2d');
    this.fctx = front.getContext('2d');
    const mq = matchMedia('(prefers-reduced-motion: reduce)');
    this.reduced = mq.matches;
    mq.addEventListener('change', () => {
      this.reduced = mq.matches;
      this.reduced ? this.stop(true) : this.kick();
    });
    window.addEventListener('resize', this.resize);
    document.addEventListener('visibilitychange', this.onVisibility);
    this.resize();
    this.kick();
    return () => {
      this.stop(true);
      window.removeEventListener('resize', this.resize);
      document.removeEventListener('visibilitychange', this.onVisibility);
      this.back = this.front = null;
      this.ctx = this.fctx = null;
    };
  }

  /** Kar yoğunluğu (0 = kapalı). */
  setSnow(density: number) {
    this.snowDensity = density;
    this.seedSnow();
    this.kick();
  }

  /** Confetti patlaması (aynı döngüde çizilir). */
  confetti() {
    if (this.reduced || !this.w) return;
    const n = this.mobile ? 90 : 220;
    this.burstStart = performance.now();
    this.bits = Array.from({ length: n }, (_, i) => {
      const fromLeft = i % 2 === 0;
      const angle = (fromLeft ? -60 : -120) * (Math.PI / 180) + (Math.random() - 0.5) * 0.9;
      const speed = 520 + Math.random() * 620;
      return {
        x: fromLeft ? -10 : this.w + 10,
        y: this.h * (0.55 + Math.random() * 0.25),
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 12,
        size: 5 + Math.random() * 7,
        color: CONFETTI_COLORS[i % CONFETTI_COLORS.length]!,
        shape: i % 3,
        flip: Math.random() * Math.PI,
      };
    });
    this.kick();
  }

  private resize = () => {
    if (!this.back || !this.front || !this.ctx || !this.fctx) return;
    this.dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    for (const [c, x] of [[this.back, this.ctx], [this.front, this.fctx]] as const) {
      c.width = Math.round(this.w * this.dpr);
      c.height = Math.round(this.h * this.dpr);
      x.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    }
    this.seedSnow();
  };

  private seedSnow() {
    const target = Math.round((this.mobile ? 30 : 80) * this.snowDensity);
    this.flakes = Array.from({ length: target }, () => this.flake());
  }

  private flake(y?: number): Flake {
    return {
      x: Math.random() * this.w,
      y: y ?? Math.random() * this.h,
      r: 0.6 + Math.random() * 1.8,
      vy: 8 + Math.random() * 22,
      sway: 6 + Math.random() * 16,
      phase: Math.random() * Math.PI * 2,
      a: 0.25 + Math.random() * 0.5,
    };
  }

  private onVisibility = () => (document.hidden ? this.stop(false) : this.kick());

  private active() {
    return !this.reduced && !document.hidden && !!this.ctx && (this.flakes.length > 0 || this.bits.length > 0);
  }

  private kick() {
    if (this.raf || !this.active()) return;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  private stop(clear: boolean) {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    if (clear) {
      this.ctx?.clearRect(0, 0, this.w, this.h);
      this.fctx?.clearRect(0, 0, this.w, this.h);
    }
  }

  private frame = (now: number) => {
    this.raf = 0;
    const ctx = this.ctx;
    if (!ctx || !this.active()) return;
    const dt = Math.min((now - this.last) / 1000, 0.05);
    this.last = now;
    ctx.clearRect(0, 0, this.w, this.h);

    // kar
    ctx.fillStyle = '#ffffff';
    for (const f of this.flakes) {
      f.y += f.vy * dt;
      f.phase += dt * 0.8;
      if (f.y > this.h + 4) Object.assign(f, this.flake(-4));
      ctx.globalAlpha = f.a;
      ctx.beginPath();
      ctx.arc(f.x + Math.sin(f.phase) * f.sway, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // confetti (ön canvas)
    const fc = this.fctx!;
    if (this.bits.length || this.frontDirty) {
      fc.clearRect(0, 0, this.w, this.h);
      this.frontDirty = this.bits.length > 0;
    }
    if (this.bits.length) {
      const age = (now - this.burstStart) / 1000;
      const alpha = Math.max(0, 1 - Math.max(0, age - 3.2) / 1.2);
      for (const p of this.bits) {
        p.vy += 900 * dt;
        p.vx *= 1 - 1.6 * dt;
        p.vy *= 1 - 0.9 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += p.vr * dt;
        p.flip += dt * 9;
        fc.save();
        fc.translate(p.x, p.y);
        fc.rotate(p.rot);
        fc.scale(1, Math.cos(p.flip));
        fc.globalAlpha = alpha;
        fc.fillStyle = p.color;
        if (p.shape === 0) fc.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
        else if (p.shape === 1) {
          fc.beginPath();
          fc.arc(0, 0, p.size / 3, 0, Math.PI * 2);
          fc.fill();
        } else fc.fillRect(-p.size / 4, -p.size / 2, p.size / 2, p.size);
        fc.restore();
      }
      if (age > 4.5) this.bits = [];
    }
    ctx.globalAlpha = 1;
    fc.globalAlpha = 1;
    this.raf = requestAnimationFrame(this.frame);
  };
}

export const fx = new Fx();
