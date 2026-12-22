import { createReadStream, existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import sharp from 'sharp';
import { IMAGE_MAX_BYTES, IMAGE_MAX_WIDTH, scanImages } from './server/game/images';

const backend = `http://localhost:${process.env.PORT ?? 3000}`;
const dataDir = resolve(import.meta.dirname, 'data', 'questions');
const flagDir = resolve(import.meta.dirname, 'node_modules', 'flag-icons', 'flags', '4x3');

/** Soru bankasında geçen bayrak kodları (type=flag). */
function usedFlags(): string[] {
  const codes = new Set<string>();
  for (const f of readdirSync(dataDir).filter((x) => x.endsWith('.json'))) {
    for (const q of JSON.parse(readFileSync(resolve(dataDir, f), 'utf8')) as { type?: string; flag?: string }[]) {
      if (q.type === 'flag' && q.flag && /^[a-z]{2}$/.test(q.flag)) codes.add(q.flag);
    }
  }
  return [...codes].sort();
}

/**
 * flag-icons (MIT) SVG'leri self-host: build'de yalnızca soru bankasında kullanılan bayraklar
 * dist/client/flags/<kod>.svg olarak kopyalanır; dev sunucusunda node_modules'tan servis edilir.
 * İstemci bayrağı ihtiyaç anında (geri sayımda önden) yükler, JS bundle'ına girmez.
 */
function flagsPlugin(): Plugin {
  return {
    name: 'quizmas-flags',
    configureServer(server) {
      server.middlewares.use('/flags', (req, res, next) => {
        const m = /^\/([a-z]{2})\.svg$/.exec(req.url ?? '');
        const file = m ? resolve(flagDir, `${m[1]}.svg`) : '';
        if (!m || !existsSync(file)) return next();
        res.setHeader('Content-Type', 'image/svg+xml');
        createReadStream(file).pipe(res);
      });
    },
    generateBundle() {
      for (const code of usedFlags()) {
        const file = resolve(flagDir, `${code}.svg`);
        if (!existsSync(file)) this.error(`flag-icons: ${code}.svg yok`);
        this.emitFile({ type: 'asset', fileName: `flags/${code}.svg`, source: readFileSync(file) });
      }
    },
  };
}

/** Kaynak görseli ~800 px webp'ye çevirir; 120 KB'ı aşarsa kaliteyi adım adım düşürür. */
async function toWebp(file: string): Promise<{ buf: Buffer; quality: number }> {
  let out = { buf: Buffer.alloc(0), quality: 0 };
  for (const quality of [82, 74, 66, 58, 50, 42]) {
    const buf = await sharp(file).rotate().resize({ width: IMAGE_MAX_WIDTH, withoutEnlargement: true }).webp({ quality, effort: 5 }).toBuffer();
    out = { buf, quality };
    if (buf.length <= IMAGE_MAX_BYTES) break;
  }
  return out;
}

/**
 * Soru görselleri (type=image) self-host: data/images/ altındaki kaynaklar build'de ~800 px webp'ye
 * küçültülüp dist/client/images/<içerik-hash>.webp olarak yazılır (adres dosya adını, yani cevabı sızdırmaz).
 * Dev sunucusunda aynı adres istek anında dönüştürülür.
 */
function imagesPlugin(): Plugin {
  const root = resolve(import.meta.dirname, 'data');
  return {
    name: 'quizmas-images',
    configureServer(server) {
      const cache = new Map<string, Buffer>();
      server.middlewares.use('/images', (req, res, next) => {
        const m = /^\/([0-9a-f]{16})\.webp$/.exec(req.url ?? '');
        const file = m ? scanImages(root).get(m[1]!) : undefined;
        if (!m || !file) return next();
        const send = (buf: Buffer) => {
          res.setHeader('Content-Type', 'image/webp');
          res.end(buf);
        };
        const hit = cache.get(m[1]!);
        if (hit) return send(hit);
        toWebp(file)
          .then(({ buf }) => (cache.set(m[1]!, buf), send(buf)))
          .catch(next);
      });
    },
    async generateBundle() {
      for (const [hash, file] of scanImages(root)) {
        const { buf, quality } = await toWebp(file);
        if (buf.length > IMAGE_MAX_BYTES) this.warn(`görsel ${file}: ${Math.round(buf.length / 1024)} KB (> ${IMAGE_MAX_BYTES / 1024} KB, q=${quality})`);
        this.emitFile({ type: 'asset', fileName: `images/${hash}.webp`, source: buf });
      }
    },
  };
}

export default defineConfig({
  root: resolve(import.meta.dirname, 'client'),
  publicDir: resolve(import.meta.dirname, 'client', 'public'),
  plugins: [react(), tailwindcss(), flagsPlugin(), imagesPlugin()],
  build: {
    outDir: resolve(import.meta.dirname, 'dist', 'client'),
    emptyOutDir: true,
    target: 'es2022',
    cssCodeSplit: true,
  },
  server: {
    host: true,
    port: 5173,
    proxy: {
      '/api': backend,
      '/socket.io': { target: backend, ws: true },
    },
  },
});
