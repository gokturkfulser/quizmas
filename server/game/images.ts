// Soru görselleri (type=image): kaynak dosyalar data/images/ altında, yayında /images/<hash>.webp.
// Adres dosya adından değil içerikten türetilir: "tarkan.jpg" gibi bir ad cevabı sızdırmasın.
// Aynı fonksiyonu sunucu (soru yükleyici) ve Vite eklentisi (build'de webp üretimi) kullanır.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, normalize, relative, sep } from 'node:path';

export const IMAGE_EXT = /\.(jpe?g|png|webp|avif)$/i;
/** Build hedefi: genişlik ~800 px webp, dosya başına ≤ 120 KB. */
export const IMAGE_MAX_WIDTH = 800;
export const IMAGE_MAX_BYTES = 120 * 1024;

/** data/images içindeki göreli yol güvenli mi (klasör dışına çıkmıyor, uzantı doğru). */
export function safeImagePath(imagesDir: string, rel: unknown): string | null {
  if (typeof rel !== 'string' || !rel.trim() || !IMAGE_EXT.test(rel)) return null;
  const abs = normalize(join(imagesDir, rel));
  const r = relative(imagesDir, abs);
  if (!r || r.startsWith('..') || r.split(sep).includes('..')) return null;
  return abs;
}

export const imageHash = (buf: Buffer) => createHash('sha256').update(buf).digest('hex').slice(0, 16);
export const imageUrl = (hash: string) => `/images/${hash}.webp`;

/** Soru dosyalarında geçen tüm görseller: hash → kaynak dosya (build ve dev sunucusu için). */
export function scanImages(dataDir: string): Map<string, string> {
  const out = new Map<string, string>();
  const qDir = join(dataDir, 'questions');
  const imagesDir = join(dataDir, 'images');
  for (const f of readdirSync(qDir).filter((x) => x.endsWith('.json'))) {
    const list = JSON.parse(readFileSync(join(qDir, f), 'utf8')) as { type?: string; image?: string }[];
    for (const q of list) {
      if (q.type !== 'image') continue;
      const abs = safeImagePath(imagesDir, q.image);
      if (!abs || !existsSync(abs)) continue;
      out.set(imageHash(readFileSync(abs)), abs);
    }
  }
  return out;
}
