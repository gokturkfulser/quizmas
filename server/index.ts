import { loadConfig } from './config.js';
import { createServer } from './app.js';

const config = loadConfig();
const server = createServer({ config });

server.http.listen(config.port, () => {
  const cats = server.bank.categories.map((c) => `${c.name} (${c.count})`).join(', ');
  console.log(`[quizmas] http://localhost:${config.port}  ·  transport: ${config.transports.join(',')}`);
  console.log(`[quizmas] kategoriler: ${cats}`);
});

const shutdown = () => {
  console.log('[quizmas] kapanıyor…');
  server.close().finally(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
