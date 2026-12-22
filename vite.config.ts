import { createReadStream, existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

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

export default defineConfig({
  root: resolve(import.meta.dirname, 'client'),
  publicDir: resolve(import.meta.dirname, 'client', 'public'),
  plugins: [react(), tailwindcss(), flagsPlugin()],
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
