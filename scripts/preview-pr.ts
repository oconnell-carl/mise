import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/server/app.js';
import { MiseDb } from '../src/server/db.js';

const projectRoot = path.resolve(import.meta.dirname, '..');
const clientIndexPath = path.resolve(projectRoot, 'dist/client/index.html');
const rawPort = process.env.PREVIEW_PORT ?? process.env.PORT ?? '3848';
const port = Number(rawPort);
const host = process.env.PREVIEW_HOST ?? '127.0.0.1';

if (!Number.isInteger(port) || port < 0 || port > 65535) {
  console.error(`Invalid preview port: ${rawPort}`);
  process.exit(1);
}

if (!fs.existsSync(clientIndexPath)) {
  console.error('dist/client/index.html is missing. Run "npm run build" or "npm run preview:pr".');
  process.exit(1);
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-pr-preview-'));
const dbPath = path.join(tmpDir, 'mise-preview.db');
const db = new MiseDb(dbPath);
const app = createApp(db);

let shuttingDown = false;
const server = app.listen(port, host, () => {
  const addr = server.address() as AddressInfo;
  console.log(
    `mise PR preview listening on http://${host}:${addr.port} (isolated db: ${dbPath})`
  );
});

const shutdown = (signal: NodeJS.Signals): void => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}; stopping mise PR preview and removing isolated db.`);
  server.close(() => {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    process.exit(0);
  });
  server.closeAllConnections();
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
