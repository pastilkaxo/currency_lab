// Маршруты API: открытые (конвертация, статистика курса) и личного кабинета (история, избранное, профиль).

import { Router } from 'express';
import { z } from 'zod';
import { publicUser } from '../auth.js';
import { isExtraCurrency } from '../rates.js';
import { EXTRA_MIN_DATE, HISTORY_PERIODS, MAX_RANGE_DAYS, daysBetween } from '../history.js';
import { BankCode, banksView } from '../banks.js';

const Currency = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, 'Код валюты — три латинские буквы, например USD');

const ConvertSchema = z.object({
  amount: z.coerce.number().positive('Сумма должна быть больше нуля').max(1e12),
  from: Currency,
  to: Currency,
});

const PairSchema = z.object({ from: Currency, to: Currency });

const ProfileSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  baseCurrency: Currency.optional(),
});

// --- Статистика курса: GET /rates/history (specs/002-rate-stats.md) ---

const MAX_COMPARE = 5;
const CODE_RE = /^[A-Z]{3}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const isRealDate = (s) => {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

const IsoDate = (name) => {
  const message = `Дата «${name}» должна быть в формате ГГГГ-ММ-ДД`;
  return z.string({ error: message }).trim().refine(isRealDate, message);
};

// Схема зависит от «сегодня» (end не может быть в будущем), поэтому собирается на каждый запрос.
function historySchema(today) {
  return z
    .object({
      from: z.string({ error: 'Укажите исходную валюту (from)' }).pipe(Currency),
      to: z
        .string({ error: 'Укажите от 1 до 5 валют для сравнения (to)' })
        .transform((s) => [...new Set(s.split(',').map((c) => c.trim().toUpperCase()).filter(Boolean))])
        .refine((list) => list.length >= 1, 'Укажите от 1 до 5 валют для сравнения (to)')
        .refine((list) => list.length <= MAX_COMPARE, `Для сравнения можно выбрать не больше ${MAX_COMPARE} валют`)
        .refine((list) => list.every((c) => CODE_RE.test(c)), 'Код валюты — три латинские буквы, например USD'),
      period: z
        .enum(Object.keys(HISTORY_PERIODS), { error: 'Период должен быть одним из: 7d, 30d, 90d, 1y' })
        .optional(),
      start: IsoDate('start').optional(),
      end: IsoDate('end').optional(),
    })
    .superRefine((q, ctx) => {
      // Ошибки полей (формат дат, коды валют) zod не считает прерывающими, и эта проверка всё равно
      // запускается. Перекрёстные проверки имеют смысл только на корректных полях — иначе к ошибке
      // формата добавляются лишние и неверные сообщения.
      const fieldsValid =
        typeof q.from === 'string' &&
        CODE_RE.test(q.from) &&
        Array.isArray(q.to) &&
        q.to.length >= 1 &&
        q.to.length <= MAX_COMPARE &&
        q.to.every((c) => CODE_RE.test(c)) &&
        (q.period === undefined || Object.hasOwn(HISTORY_PERIODS, q.period)) &&
        (q.start === undefined || isRealDate(q.start)) &&
        (q.end === undefined || isRealDate(q.end));
      if (!fieldsValid) return;
      const issue = (message) => ctx.addIssue({ code: 'custom', message });
      if (q.to.includes(q.from)) issue('Исходная валюта не может быть среди валют сравнения');
      const hasRange = q.start !== undefined || q.end !== undefined;
      if (q.period && hasRange) return issue('Укажите либо период (period), либо даты start и end — не одновременно');
      if (!q.period && !hasRange) return issue('Укажите период (period) или даты start и end');
      if (q.period) return;
      if (q.start === undefined || q.end === undefined) return issue('Укажите обе даты: start и end');
      if (q.start > q.end) return issue('Дата начала (start) не может быть позже даты конца (end)');
      if (q.end > today) return issue('Дата конца (end) не может быть в будущем');
      if (daysBetween(q.start, q.end) > MAX_RANGE_DAYS) {
        issue(`Диапазон не может быть больше ${MAX_RANGE_DAYS} дней`);
      }
      if ([q.from, ...q.to].some(isExtraCurrency) && q.start < EXTRA_MIN_DATE) {
        issue(`Для выбранных валют история доступна начиная с ${EXTRA_MIN_DATE}`);
      }
    });
}

// Открытые маршруты (spec 006): auth — optionalAuth, req.user есть только у вошедшего.
export function publicRouter({ db, rates, history, nbp, auth }) {
  const r = Router();

  // Курсы покупки и продажи: NBP + банки, введённые админом (spec 008). Открыто всем.
  r.get('/banks', async (req, res) => {
    const currency = BankCode.parse(req.query.currency ?? 'EUR');
    res.json(banksView({ table: await nbp.table(), banks: db.listBanks(), currency }));
  });

  r.post('/convert', auth, async (req, res) => {
    const { amount, from, to } = ConvertSchema.parse(req.body);
    const result = await rates.convert(amount, from, to);
    // Историю ведём только для вошедших; гостевые конвертации нигде не сохраняются.
    if (req.user) db.addConversion(req.user.id, result);
    res.json(result);
  });

  r.get('/rates/history', auth, async (req, res) => {
    const query = historySchema(history.today()).parse(req.query);
    res.json(await history.history(query));
  });

  return r;
}

// Маршруты личного кабинета — только после requireAuth.
export function apiRouter({ db, rates }) {
  const r = Router();

  r.get('/me', (req, res) => res.json({ user: publicUser(req.user) }));

  r.patch('/me', async (req, res) => {
    const patch = ProfileSchema.parse(req.body);
    if (patch.baseCurrency) await rates.rate(patch.baseCurrency, patch.baseCurrency); // проверка, что валюта известна
    const user = db.updateUser(req.user.id, patch);
    res.json({ user: publicUser(user) });
  });

  r.get('/history', (req, res) => res.json({ items: db.listConversions(req.user.id) }));
  r.delete('/history', (req, res) => {
    db.clearConversions(req.user.id);
    res.status(204).end();
  });

  r.get('/favorites', (req, res) => res.json({ items: db.listFavorites(req.user.id) }));
  r.post('/favorites', async (req, res) => {
    const { from, to } = PairSchema.parse(req.body);
    await rates.rate(from, to); // проверка, что обе валюты известны
    res.status(201).json(db.addFavorite(req.user.id, from, to));
  });
  r.delete('/favorites/:id', (req, res) => {
    const removed = db.removeFavorite(req.user.id, req.params.id);
    res.status(removed ? 204 : 404).end();
  });

  return r;
}
