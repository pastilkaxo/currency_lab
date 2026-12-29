// Сборка приложения отдельно от запуска: так его удобно тестировать без реального порта.

import express from 'express';
import { ZodError } from 'zod';
import { authRouter, requireAuth } from './auth.js';
import { apiRouter } from './routes/api.js';
import { createHistoryProvider } from './history.js';

export function createApp({ db, rates, history, jwtSecret }) {
  // Без явного провайдера истории (старые тесты) — учебный ряд, валюты проверяются по rates.
  history ??= createHistoryProvider({ source: 'sample', rates });

  const app = express();
  app.use(express.json({ limit: '100kb' }));

  app.get('/api/health', (req, res) => res.json({ ok: true }));

  // Список валют открыт без входа: он нужен и на странице логина.
  app.get('/api/currencies', async (req, res) => res.json(await rates.currencies()));

  app.use('/api/auth', authRouter({ db, jwtSecret }));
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
