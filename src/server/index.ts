import path from 'node:path';
import { MiseDb } from './db.js';
import { createApp } from './app.js';

const PROJECT_ROOT = path.resolve(import.meta.dirname, '../..');
const PORT = Number(process.env.PORT ?? 3847);
// Default to loopback; expose over Tailscale with `tailscale serve --bg 3847` (or set HOST=0.0.0.0 explicitly)
const HOST = process.env.HOST ?? '127.0.0.1';
const DB_PATH = process.env.MISE_DB_PATH ?? path.resolve(PROJECT_ROOT, 'data/mise.db');

process.on('unhandledRejection', (reason) => {
  console.error('[mise] Unhandled promise rejection:', reason);
});

process.on('uncaughtException', (err) => {
  console.error('[mise] Uncaught exception:', err);
});

const db = new MiseDb(DB_PATH);
const app = createApp(db);

app.listen(PORT, HOST, () => {
  console.log(`mise listening on http://${HOST}:${PORT} (db: ${DB_PATH})`);
});
