// Курсы польских банков (specs/008-bank-rates.md): схемы проверки и сборка ответа для страницы «Банки».
// Котировки банков вводит администратор — source: 'manual', всегда с датой обновления.

import { z } from 'zod';
import { NBP_CURRENCIES } from './nbp.js';

const MAX_DECIMALS = 6; // HUF и JPY котируются за 1 единицу: 0.012014
const hasFewDecimals = (n) => Number.isFinite(n) && Math.abs(n * 10 ** MAX_DECIMALS - Math.round(n * 10 ** MAX_DECIMALS)) < 1e-6;

export const BankCode = z
  .string()
  .trim()
  .toUpperCase()
  .refine((c) => NBP_CURRENCIES.includes(c), `Валюта должна быть одной из: ${NBP_CURRENCIES.join(', ')}`);

export const BankNameSchema = z.object({
  name: z.string({ error: 'Укажите название банка' }).trim().min(1, 'Укажите название банка').max(60, 'Название — не длиннее 60 символов'),
});

const Price = (label) =>
  z.coerce
    .number({ error: `${label}: нужно число` })
    .positive(`${label}: курс должен быть больше нуля`)
    .max(1000, `${label}: слишком большой курс`)
    .refine(hasFewDecimals, `${label}: не больше ${MAX_DECIMALS} знаков после запятой`);

export const QuoteSchema = z
  .object({ bid: Price('Покупка'), ask: Price('Продажа') })
  .refine((q) => q.bid <= q.ask, 'Курс покупки не может быть выше курса продажи');

// { currency, currencies, nbp: { bid, ask, date, source } | null, banks: [...], best: { buy, sell } }
// best.buy — где выгоднее купить валюту (минимальный ask), best.sell — где выгоднее продать (максимальный bid).
export function banksView({ table, banks, currency }) {
  const nbpRate = table.rates[currency];
  const rows = banks
    .filter((b) => b.quotes[currency])
    .map((b) => {
      const q = b.quotes[currency];
      return { id: b.id, name: b.name, bid: q.bid, ask: q.ask, updatedAt: q.updatedAt, source: 'manual' };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'pl'));
  const pick = (better) => (rows.length ? rows.reduce((best, r) => (better(r, best) ? r : best)).id : null);
  return {
    currency,
    currencies: NBP_CURRENCIES,
    nbp: nbpRate ? { bid: nbpRate.bid, ask: nbpRate.ask, date: table.date, source: table.source } : null,
    banks: rows,
    best: { buy: pick((r, b) => r.ask < b.ask), sell: pick((r, b) => r.bid > b.bid) },
  };
}
