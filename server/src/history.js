// Исторические курсы для страницы «Статистика» (спецификация specs/002-rate-stats.md).
//   Валюты ЕЦБ  — один запрос к frankfurter за весь диапазон (только рабочие дни).
//   Валюты EXTRA — currency-api по датам (не больше 60 дат, до 6 запросов параллельно).
// Если любой нужный источник недоступен, ВЕСЬ ответ строится из детерминированного учебного ряда
// (source: 'sample'): live и sample в одном графике не смешиваются.

import { EXTRA_CURRENCIES, SAMPLE_RATES, UnknownCurrencyError, isExtraCurrency } from './rates.js';

export const HISTORY_PERIODS = Object.freeze({ '7d': 7, '30d': 30, '90d': 90, '1y': 365 });
export const MAX_RANGE_DAYS = 366;
export const MAX_EXTRA_DATES = 60;
export const EXTRA_MIN_DATE = '2024-03-06';

const PARALLEL = 6;
const TIMEOUT_MS = 5000;
const RECENT_TTL_MS = 10 * 60 * 1000;
// Сколько дней до начала диапазона запрашиваем у ЕЦБ, чтобы для первой даты EXTRA
// был «ближайший предыдущий рабочий день» (выходные и праздники).
const ECB_LOOKBACK_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

export function frankfurterRangeUrl(start, end, codes) {
  return `https://api.frankfurter.app/${start}..${end}?from=EUR&to=${codes.join(',')}`;
}

export function currencyApiUrls(date) {
  return [
    `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@${date}/v1/currencies/eur.json`,
    `https://${date}.currency-api.pages.dev/v1/currencies/eur.json`,
  ];
}

// --- Даты (всё в UTC, формат YYYY-MM-DD) ---

const toDay = (iso) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY_MS);
const fromDay = (n) => new Date(n * DAY_MS).toISOString().slice(0, 10);
export const addDays = (iso, n) => fromDay(toDay(iso) + n);
export const daysBetween = (a, b) => toDay(b) - toDay(a);

// Не больше MAX_EXTRA_DATES дат: каждый день или равномерная выборка, включая start и end.
export function sampleDates(start, end) {
  const n = daysBetween(start, end) + 1;
  if (n <= MAX_EXTRA_DATES) return Array.from({ length: n }, (_, i) => addDays(start, i));
  const out = [];
  for (let i = 0; i < MAX_EXTRA_DATES; i++) {
    out.push(addDays(start, Math.round((i * (n - 1)) / (MAX_EXTRA_DATES - 1))));
  }
  return out;
}

function businessDays(start, end) {
  const out = [];
  for (let d = toDay(start); d <= toDay(end); d++) {
    const wd = new Date(d * DAY_MS).getUTCDay();
    if (wd !== 0 && wd !== 6) out.push(fromDay(d));
  }
  return out;
}

// --- Учебный ряд: детерминированная функция от (валюта, дата), без случайности ---

function hash(code) {
  let h = 0;
  for (const ch of code) h = (h * 31 + ch.charCodeAt(0)) % 100003;
  return h;
}

function samplePerEur(code, date, base) {
  if (code === 'EUR') return 1;
  const t = toDay(date);
  const h = hash(code);
  const wave = 0.03 * Math.sin(t / 23 + h) + 0.012 * Math.sin(t / 6.7 + h * 2) + 0.004 * Math.sin(t / 2.3 + h * 3);
  return base * (1 + wave);
}

const precise = (n) => Number(n.toPrecision(6));

// Ошибка источника: весь ответ уходит в учебный ряд.
class SourceError extends Error {}

export function createHistoryProvider({ source = 'live', fetchImpl = fetch, now = () => new Date(), rates } = {}) {
  const live = source === 'live';
  const extraCache = new Map(); // date -> Promise<{ CODE: perEur } | null>
  const ecbCache = new Map(); // `${start}..${end}|codes` -> { at, recent, promise }

  const today = () => now().toISOString().slice(0, 10);

  async function knownCurrencies() {
    const set = new Set(EXTRA_CURRENCIES);
    if (rates) {
      for (const c of (await rates.currencies()).currencies) set.add(c);
    } else {
      for (const c of Object.keys(SAMPLE_RATES)) set.add(c);
    }
    return set;
  }

  async function sampleBase(code) {
    if (SAMPLE_RATES[code] !== undefined) return SAMPLE_RATES[code];
    // Валюта ЕЦБ без значения в учебной таблице (AUD, PLN, …): опорой служит текущий курс провайдера.
    if (rates) {
      try {
        return (await rates.rate('EUR', code)).rate;
      } catch {
        /* ниже — запасное значение */
      }
    }
    return 1;
  }

  async function getJson(url) {
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    const res = await fetchImpl(url, { signal });
    if (!res.ok) {
      const err = new SourceError(`HTTP ${res.status}`);
      err.httpStatus = res.status;
      throw err;
    }
    return res.json();
  }

  // --- ЕЦБ ---
  async function loadEcb(start, end, codes) {
    let json;
    try {
      json = await getJson(frankfurterRangeUrl(start, end, codes));
    } catch (err) {
      throw new SourceError(`frankfurter: ${err.message}`);
    }
    if (!json || typeof json.rates !== 'object' || json.rates === null) {
      throw new SourceError('frankfurter: неожиданный ответ');
    }
    const byDate = new Map();
    for (const date of Object.keys(json.rates).sort()) {
      const day = json.rates[date] || {};
      const row = { EUR: 1 };
      for (const c of codes) row[c] = Number.isFinite(day[c]) && day[c] > 0 ? day[c] : null;
      byDate.set(date, row);
    }
    return byDate; // Map<date, { CODE: perEur | null }>
  }

  function ecbRange(start, end, codes) {
    const key = `${start}..${end}|${codes.join(',')}`;
    const hit = ecbCache.get(key);
    if (hit && (!hit.recent || Date.now() - hit.at < RECENT_TTL_MS)) return hit.promise;
    const promise = loadEcb(start, end, codes);
    const entry = { at: Date.now(), recent: daysBetween(end, today()) <= 1, promise };
    ecbCache.set(key, entry);
    promise.catch(() => {
      if (ecbCache.get(key) === entry) ecbCache.delete(key);
    });
    return promise;
  }

  // --- currency-api ---
  async function loadExtraDate(date) {
    let lastErr;
    let all404 = true;
    for (const url of currencyApiUrls(date)) {
      try {
        const json = await getJson(url);
        if (!json || typeof json.eur !== 'object' || json.eur === null) throw new SourceError('неожиданный ответ');
        const row = {};
        for (const code of EXTRA_CURRENCIES) {
          const v = json.eur[code.toLowerCase()];
          row[code] = Number.isFinite(v) && v > 0 ? v : null;
        }
        return row;
      } catch (err) {
        lastErr = err;
        if (err.httpStatus !== 404) all404 = false;
      }
    }
    // 404 по обоим адресам — архива за эту дату нет (пропуски бывают, а сегодняшний день
    // может быть ещё не опубликован): это «нет данных» (null), а не сбой источника.
    if (all404) return null;
    throw new SourceError(`currency-api ${date}: ${lastErr?.message ?? 'ошибка'}`);
  }

  function extraDate(date) {
    const hit = extraCache.get(date);
    if (hit) return hit;
    const promise = loadExtraDate(date);
    extraCache.set(date, promise);
    promise.then(
      // «Нет данных» за последние дни не кэшируем: их скоро опубликуют.
      (row) => row === null && daysBetween(date, today()) <= 1 && extraCache.delete(date),
      () => extraCache.delete(date),
    );
    return promise;
  }

  // Не более PARALLEL запросов одновременно; после первого сбоя новые не начинаем.
  async function extraDates(dates) {
    const result = new Map();
    let next = 0;
    let failed = null;
    async function worker() {
      while (!failed && next < dates.length) {
        const date = dates[next++];
        try {
          result.set(date, await extraDate(date));
        } catch (err) {
          failed ??= err;
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(PARALLEL, dates.length) }, worker));
    if (failed) throw failed;
    // Ни одной даты с данными — источник фактически недоступен.
    if (dates.length && [...result.values()].every((row) => row === null)) {
      throw new SourceError('currency-api: нет данных ни за одну дату');
    }
    return result;
  }

  // --- Сборка ответа ---

  function pairProvider(from, code) {
    const parts = [from, code].filter((c) => c !== 'EUR').map((c) => (isExtraCurrency(c) ? 'currency-api' : 'ecb'));
    const set = new Set(parts);
    return set.size > 1 ? 'mixed' : [...set][0];
  }

  const cross = (row, from, code) => {
    const a = row?.[from];
    const b = row?.[code];
    return a == null || b == null ? null : precise(b / a);
  };

  async function liveSeries({ from, to, start, end }) {
    const codes = [from, ...to];
    const ecbCodes = codes.filter((c) => c !== 'EUR' && !isExtraCurrency(c));
    const extraCodes = codes.filter(isExtraCurrency);
    const hasExtra = extraCodes.length > 0;
    const dates = hasExtra ? sampleDates(start, end) : null;

    const [ecb, extra] = await Promise.all([
      ecbCodes.length ? ecbRange(hasExtra ? addDays(start, -ECB_LOOKBACK_DAYS) : start, end, ecbCodes) : null,
      hasExtra ? extraDates(dates) : null,
    ]);

    let pointDates;
    if (hasExtra) pointDates = dates;
    else if (ecb) pointDates = [...ecb.keys()].filter((d) => d >= start && d <= end);
    else pointDates = businessDays(start, end); // недостижимо: from ∈ to запрещено, EUR→EUR не бывает

    const ecbDates = ecb ? [...ecb.keys()] : [];
    let j = -1;
    const points = pointDates.map((date) => {
      const row = { EUR: 1 };
      if (ecb) {
        // ближайший рабочий день ЕЦБ не позже date (даты отсортированы)
        while (j + 1 < ecbDates.length && ecbDates[j + 1] <= date) j++;
        const ecbRow = j >= 0 ? ecb.get(ecbDates[j]) : null;
        for (const c of ecbCodes) row[c] = ecbRow ? ecbRow[c] : null;
      }
      if (extra) {
        const exRow = extra.get(date);
        for (const c of extraCodes) row[c] = exRow ? exRow[c] : null;
      }
      const values = {};
      for (const c of to) values[c] = cross(row, from, c);
      return { date, rates: values };
    });

    const providers = {};
    for (const c of to) providers[c] = pairProvider(from, c);
    return { source: 'live', providers, points };
  }

  async function sampleSeries({ from, to, start, end }) {
    const codes = [from, ...to];
    const hasExtra = codes.some(isExtraCurrency);
    const dates = hasExtra ? sampleDates(start, end) : businessDays(start, end);
    const bases = {};
    for (const c of codes) bases[c] = await sampleBase(c);
    const points = dates.map((date) => {
      const values = {};
      const f = samplePerEur(from, date, bases[from]);
      for (const c of to) values[c] = precise(samplePerEur(c, date, bases[c]) / f);
      return { date, rates: values };
    });
    const providers = {};
    for (const c of to) providers[c] = 'sample';
    return { source: 'sample', providers, points };
  }

  return {
    today,

    // query: { from, to: string[], period? , start?, end? } — уже проверено zod-схемой маршрута.
    // -> { from, to, start, end, source: 'live'|'sample', providers: { CODE: provider }, points: [{ date, rates }] }
    async history({ from, to, period, start, end }) {
      const known = await knownCurrencies();
      for (const c of [from, ...to]) if (!known.has(c)) throw new UnknownCurrencyError(c);

      if (period) {
        end = today();
        start = addDays(end, -HISTORY_PERIODS[period]);
        // Для валют EXTRA данных раньше EXTRA_MIN_DATE нет.
        if ([from, ...to].some(isExtraCurrency) && start < EXTRA_MIN_DATE) start = EXTRA_MIN_DATE;
      }
      const q = { from, to, start, end };

      let series;
      if (live) {
        try {
          series = await liveSeries(q);
        } catch (err) {
          if (!(err instanceof SourceError)) throw err;
          console.warn(`[history] источник недоступен (${err.message}), весь ряд — учебный`);
          series = await sampleSeries(q);
        }
      } else {
        series = await sampleSeries(q);
      }
      return { from, to, start, end, ...series };
    },
  };
}
