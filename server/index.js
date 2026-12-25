import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { openDb, migrate } from './db.js';
import { createApp } from './app.js';
import { seedIfEmpty } from './seed.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dbPath = process.env.DB_PATH || join(root, 'data', 'lead-desk.db');
mkdirSync(dirname(dbPath), { recursive: true });

const db = openDb(dbPath);
migrate(db);
if (seedIfEmpty(db)) console.log('Seeded 5 users and 400 leads.');

const app = createApp({ db });
const dist = join(root, 'dist');
app.use(express.static(dist));
app.use((req, res, next) => {
  if (req.method !== 'GET' || req.path.startsWith('/api')) return next();
  res.sendFile(join(dist, 'index.html'));
});

const port = Number(process.env.PORT || 4000);
app.listen(port, '0.0.0.0', () => console.log(`Lead Desk on http://localhost:${port}`));
