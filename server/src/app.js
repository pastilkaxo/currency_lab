// Сборка приложения отдельно от запуска: так его удобно тестировать без реального порта.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import express from 'express';
import { ZodError } from 'zod';
import { authRouter, optionalAuth, requireAdmin, requireAuth } from './auth.js';
import { apiRouter, publicRouter } from './routes/api.js';
import { adminRouter } from './routes/admin.js';
import { createHistoryProvider } from './history.js';
import { createNbpProvider } from './nbp.js';

// Версия и коммит для /api/health: по ним пайплайн деплоя понимает, что выкатилась нужная сборка (spec 005).
const VERSION = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../package.json'), 'utf8')).version;
const COMMIT = process.env.RENDER_GIT_COMMIT || 'local';

// CORS для клиента на другом адресе (GitHub Pages, spec 004). Разрешён только один origin;
// без corsOrigin заголовки не ставятся — в dev клиент ходит через прокси Vite.
function cors(corsOrigin) {
  return (req, res, next) => {
    if (!corsOrigin || req.headers.origin !== corsOrigin) return next();
    res.set({
      'Access-Control-Allow-Origin': corsOrigin,
      'Access-Control-Allow-Headers': 'content-type, authorization',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
      'Access-Control-Max-Age': '600',
      Vary: 'Origin',
    });
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  };
}

export function createApp({ db, rates, history, nbp, jwtSecret, corsOrigin }) {
  // Без явного провайдера истории (старые тесты) — учебный ряд, валюты проверяются по rates.
  history ??= createHistoryProvider({ source: 'sample', rates });
  nbp ??= createNbpProvider({ source: 'sample' });

  const app = express();
  app.use(cors(corsOrigin));
  app.use(express.json({ limit: '100kb' }));

  app.get('/api/health', (req, res) => res.json({ ok: true, version: VERSION, commit: COMMIT }));

  // Список валют открыт без входа: он нужен и на странице логина.
  app.get('/api/currencies', async (req, res) => res.json(await rates.currencies()));

  app.use('/api/auth', authRouter({ db, jwtSecret }));
  // Админ-панель (spec 007): только для role === 'admin'.
  app.use('/api/admin', requireAuth({ db, jwtSecret }), requireAdmin, adminRouter({ db }));
  // Конвертер и статистика открыты гостям (spec 006); всё личное — только после входа.
  app.use('/api', publicRouter({ db, rates, history, nbp, auth: optionalAuth({ db, jwtSecret }) }));
  app.use('/api', requireAuth({ db, jwtSecret }), apiRouter({ db, rates, history }));

  // Единый обработчик ошибок. Express 5 сам передаёт сюда ошибки из async-обработчиков.
  app.use((err, req, res, next) => {
    if (err instanceof ZodError) {
      return res.status(400).json({ error: err.issues.map((i) => i.message).join('; ') });
    }
    if (err.status && err.status < 500) {
      return res.status(err.status).json({ error: err.message });
    }
    console.error(err);
    // Детали внутренней ошибки не отдаём клиенту — только в лог сервера.
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  });

  return app;
}
