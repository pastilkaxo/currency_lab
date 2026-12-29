import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

import bcrypt from 'bcryptjs';

import { createApp } from './app.js';
import { createDb } from './db.js';
import { createRatesProvider } from './rates.js';
import { createHistoryProvider } from './history.js';
import { createNbpProvider } from './nbp.js';

// Подхватываем server/.env, если он есть (встроено в Node 21.7+).
const envFile = resolve(import.meta.dirname, '../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

let jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret) {
  jwtSecret = randomBytes(32).toString('hex');
  console.warn('[auth] JWT_SECRET не задан — сгенерирован временный. После перезапуска все сессии сбросятся.');
}

const db = createDb();

// Администратор из env (spec 007). На Render база сбрасывается при передеплое — админ создаётся
// заново при каждом старте, и никто не успеет занять его email. Пароль в лог не пишем.
const { ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
if (ADMIN_EMAIL || ADMIN_PASSWORD) {
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD || ADMIN_PASSWORD.length < 8 || !ADMIN_EMAIL.includes('@')) {
    console.error('[admin] Нужны ADMIN_EMAIL и ADMIN_PASSWORD (не короче 8 символов) — администратор не создан.');
  } else {
    db.ensureAdmin({ email: ADMIN_EMAIL.trim(), passwordHash: await bcrypt.hash(ADMIN_PASSWORD, 10) });
    console.log(`[admin] Администратор: ${ADMIN_EMAIL.trim().toLowerCase()}`);
  }
}

const ratesSource = process.env.RATES_SOURCE ?? 'live';
const rates = createRatesProvider({ source: ratesSource });
const app = createApp({
  db,
  rates,
  history: createHistoryProvider({ source: ratesSource, rates }),
  nbp: createNbpProvider({ source: ratesSource }),
  jwtSecret,
  corsOrigin: process.env.CORS_ORIGIN,
});

const port = Number(process.env.PORT ?? 3001);
app.listen(port, () => console.log(`API: http://localhost:${port}/api/health`));
