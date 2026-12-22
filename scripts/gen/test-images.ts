// Test kategorisi için yapay "fotoğraflar" (gerçek kişi yok): data/images/test/*.png
// Kullanım: npx tsx scripts/gen/test-images.ts
// Kasıtlı olarak büyük (1200×1600) üretilir; build bunları ~800 px webp'ye küçültür. Yüzler üst kısımda,
// imageFocus ile kırpmada kesilmediği ekran görüntüsünde görülsün.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { findRoot } from '../../server/config.js';

const out = join(findRoot(), 'data', 'images', 'test');
mkdirSync(out, { recursive: true });

interface Spec {
  file: string;
  w: number;
  h: number;
  bg: [string, string];
  skin: string;
  hair: string;
  /** Yüz merkezi (oran). */
  fx: number;
  fy: number;
  hat?: boolean;
  label: string;
}

const specs: Spec[] = [
  { file: 'kardan-adam.png', w: 1200, h: 1600, bg: ['#1b2a6b', '#5b3bb5'], skin: '#f4f6ff', hair: '#e03a3a', fx: 0.5, fy: 0.24, hat: true, label: 'TEST 1' },
  { file: 'noel-baba.png', w: 1200, h: 1600, bg: ['#5a1020', '#c0392b'], skin: '#f2c7a5', hair: '#ffffff', fx: 0.42, fy: 0.3, hat: true, label: 'TEST 2' },
  { file: 'geyik.png', w: 1600, h: 1100, bg: ['#0f3d2e', '#22b07d'], skin: '#a86b3c', hair: '#5a3418', fx: 0.66, fy: 0.36, label: 'TEST 3' },
];

for (const s of specs) {
  const cx = s.w * s.fx;
  const cy = s.h * s.fy;
  const r = Math.min(s.w, s.h) * 0.17;
  const stars = Array.from({ length: 60 }, (_, i) => {
    const x = (i * 197) % s.w;
    const y = (i * 131) % s.h;
    return `<circle cx="${x}" cy="${y}" r="${2 + (i % 4)}" fill="white" opacity="${0.15 + (i % 5) * 0.08}"/>`;
  }).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${s.w}" height="${s.h}">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${s.bg[0]}"/><stop offset="1" stop-color="${s.bg[1]}"/></linearGradient>
  <radialGradient id="v" cx="0.5" cy="0.4" r="0.8"><stop offset="0.6" stop-color="black" stop-opacity="0"/><stop offset="1" stop-color="black" stop-opacity="0.45"/></radialGradient></defs>
  <rect width="100%" height="100%" fill="url(#g)"/>${stars}
  <ellipse cx="${cx}" cy="${cy + r * 2.6}" rx="${r * 1.9}" ry="${r * 1.6}" fill="${s.hair}" opacity="0.9"/>
  <circle cx="${cx}" cy="${cy}" r="${r}" fill="${s.skin}"/>
  <circle cx="${cx - r * 0.36}" cy="${cy - r * 0.15}" r="${r * 0.1}" fill="#1a1a2e"/>
  <circle cx="${cx + r * 0.36}" cy="${cy - r * 0.15}" r="${r * 0.1}" fill="#1a1a2e"/>
  <path d="M ${cx - r * 0.4} ${cy + r * 0.3} Q ${cx} ${cy + r * 0.65} ${cx + r * 0.4} ${cy + r * 0.3}" stroke="#1a1a2e" stroke-width="${r * 0.08}" fill="none" stroke-linecap="round"/>
  <polygon points="${cx},${cy + r * 0.02} ${cx + r * 0.45},${cy + r * 0.12} ${cx},${cy + r * 0.2}" fill="#f39c12"/>
  ${s.hat ? `<polygon points="${cx - r * 1.05},${cy - r * 0.7} ${cx + r * 1.05},${cy - r * 0.7} ${cx + r * 0.2},${cy - r * 2.1}" fill="#d63031"/><circle cx="${cx + r * 0.2}" cy="${cy - r * 2.1}" r="${r * 0.18}" fill="white"/><rect x="${cx - r * 1.1}" y="${cy - r * 0.85}" width="${r * 2.2}" height="${r * 0.3}" rx="${r * 0.15}" fill="white"/>` : ''}
  <text x="${s.w - 40}" y="${s.h - 40}" text-anchor="end" font-family="Arial, sans-serif" font-weight="bold" font-size="${Math.round(s.h * 0.05)}" fill="white" opacity="0.55">${s.label}</text>
  <rect width="100%" height="100%" fill="url(#v)"/></svg>`;
  await sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toFile(join(out, s.file));
  console.log('✓', s.file);
}
