import path from 'node:path';
import { MiseDb } from './db.js';
import { createApp } from './app.js';

const PORT = Number(process.env.PORT ?? 3847);
const HOST = process.env.HOST ?? '0.0.0.0';
const DB_PATH = process.env.MISE_DB_PATH ?? path.resolve(process.cwd(), 'data/mise.db');

const db = new MiseDb(DB_PATH);
const app = createApp(db);

app.listen(PORT, HOST, () => {
  console.log(`mise listening on http://${HOST}:${PORT} (db: ${DB_PATH})`);
});
