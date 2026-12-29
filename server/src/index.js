import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

import { createApp } from './app.js';
import { createDb } from './db.js';
import { createRatesProvider } from './rates.js';
import { createHistoryProvider } from './history.js';

// Подхватываем server/.env, если он есть (встроено в Node 21.7+).
const envFile = resolve(import.meta.dirname, '../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

let jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret) {
  jwtSecret = randomBytes(32).toString('hex');
  console.warn('[auth] JWT_SECRET не задан — сгенерирован временный. После перезапуска все сессии сбросятся.');
}

const ratesSource = process.env.RATES_SOURCE ?? 'live';
const rates = createRatesProvider({ source: ratesSource });
const app = createApp({
  db: createDb(),
  rates,
  history: createHistoryProvider({ source: ratesSource, rates }),
  jwtSecret,
  corsOrigin: process.env.CORS_ORIGIN,
});

const port = Number(process.env.PORT ?? 3001);
app.listen(port, () => console.log(`API: http://localhost:${port}/api/health`));
