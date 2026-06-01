import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import fastifyCors from '@fastify/cors';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeFileSync, unlinkSync, existsSync } from 'node:fs';
import { registerStatsRoutes } from './api/stats.js';
import { registerSessionsRoutes } from './api/sessions.js';
import { registerTokensRoutes } from './api/tokens.js';
import { runSync } from '../ingestion/ingestor.js';
import { getDataDir } from '../storage/db.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

export function getPidFile(): string {
  return join(getDataDir(), 'dashboard.pid');
}

export async function startDashboard(port: number): Promise<void> {
  // Run sync before starting
  console.log('Syncing data...');
  runSync();

  const app = Fastify({ logger: false });

  await app.register(fastifyCors, { origin: true });
  await app.register(fastifyStatic, {
    root: join(__dirname, 'public'),
    prefix: '/',
  });

  registerStatsRoutes(app);
  registerSessionsRoutes(app);
  registerTokensRoutes(app);

  // Manual sync endpoint
  app.post('/api/sync', async () => {
    const result = runSync();
    return result;
  });

  try {
    await app.listen({ port, host: '127.0.0.1' });

    const pidFile = getPidFile();
    writeFileSync(pidFile, String(process.pid), 'utf-8');

    console.log(`\nDashboard running at http://127.0.0.1:${port} (pid: ${process.pid})`);
    console.log('Background sync every 30s. Use `agent-tracing shutdown` to stop.\n');

    const syncInterval = setInterval(() => {
      try {
        runSync();
      } catch {
        // silent
      }
    }, 30_000);

    const cleanup = () => {
      console.log('\nShutting down...');
      clearInterval(syncInterval);
      try { unlinkSync(pidFile); } catch {}
      // clean up buffer.jsonl.processing if left behind
      const processingFile = join(getDataDir(), 'buffer.jsonl.processing');
      try { if (existsSync(processingFile)) unlinkSync(processingFile); } catch {}
      app.close().then(() => process.exit(0));
    };
    process.on('SIGINT', cleanup);
    process.on('SIGTERM', cleanup);
  } catch (err) {
    console.error('Failed to start dashboard:', err);
    process.exit(1);
  }
}
