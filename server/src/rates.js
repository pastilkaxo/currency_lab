// Источник курсов валют. Два независимых провайдера, оба без ключа:
//   ecb          — https://api.frankfurter.app (данные ЕЦБ, обновляются раз в рабочий день);
//   currency-api — fawazahmed0 currency-api (jsDelivr + запасной адрес), только для валют EXTRA,
//                  которых нет у ЕЦБ (RUB, KZT и др.).
// sample — встроенные учебные курсы. Они НЕ настоящие и всегда помечаются как sample,
//          чтобы ни человек, ни (позже) LLM не приняли их за реальные.
// Каждый провайдер кэшируется и деградирует отдельно (спецификация specs/001-extra-currencies.md).

// Валюты, которые берутся только из currency-api. Остальные коды currency-api игнорируются.
export const EXTRA_CURRENCIES = Object.freeze([
  'RUB', 'KZT', 'BYN', 'UAH', 'UZS', 'AMD', 'GEL', 'AZN', 'KGS',
  'TJS', 'MDL', 'AED', 'SAR', 'EGP', 'VND', 'ARS', 'TWD',
]);
const EXTRA_SET = new Set(EXTRA_CURRENCIES);

export function isExtraCurrency(code) {
  return EXTRA_SET.has(code);
}

// Курсы к EUR (сколько единиц валюты за 1 EUR). Учебные значения, не для реальных расчётов.
export const SAMPLE_RATES = Object.freeze({
  // Валюты ЕЦБ
  EUR: 1, USD: 1.1, GBP: 0.85, CHF: 0.95, JPY: 160, CNY: 7.9, TRY: 38,
  // EXTRA
  RUB: 95, KZT: 560, BYN: 3.6, UAH: 46, UZS: 14000, AMD: 430, GEL: 3, AZN: 1.9, KGS: 96,
  TJS: 12, MDL: 19.5, AED: 4, SAR: 4.1, EGP: 54, VND: 28000, ARS: 1100, TWD: 35,
});

export const FRANKFURTER_URL = 'https://api.frankfurter.app/latest?from=EUR';
export const CURRENCY_API_URLS = Object.freeze([
  'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/eur.json',
  'https://latest.currency-api.pages.dev/v1/currencies/eur.json',
]);

const CACHE_MS = 10 * 60 * 1000;
const RETRY_MS = 60 * 1000;
const TIMEOUT_MS = 5000;

// Снимок одного провайдера: { at, source: 'live'|'sample', date, rates: { CODE: perEur }, sampleCodes: Set }
// sampleCodes — коды этого провайдера, взятые из учебной таблицы.

function sampleEcb() {
  const rates = {};
  for (const [code, v] of Object.entries(SAMPLE_RATES)) if (!EXTRA_SET.has(code)) rates[code] = v;
  return { source: 'sample', date: 'sample', rates, sampleCodes: new Set(Object.keys(rates)) };
}

function sampleExtra() {
  const rates = {};
  for (const code of EXTRA_CURRENCIES) rates[code] = SAMPLE_RATES[code];
  return { source: 'sample', date: 'sample', rates, sampleCodes: new Set(EXTRA_CURRENCIES) };
}

export function createRatesProvider({ source = 'live', fetchImpl = fetch } = {}) {
  const live = source === 'live';

  async function loadEcb() {
    const res = await fetchImpl(FRANKFURTER_URL, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`frankfurter: HTTP ${res.status}`);
    const json = await res.json();
    if (!json || typeof json.rates !== 'object' || !json.date) throw new Error('frankfurter: неожиданный ответ');
    const rates = { EUR: 1 };
    for (const [code, v] of Object.entries(json.rates)) {
      // Валюты EXTRA берутся только из currency-api.
      if (!EXTRA_SET.has(code) && Number.isFinite(v) && v > 0) rates[code] = v;
    }
    return { source: 'live', date: json.date, rates, sampleCodes: new Set() };
  }

  async function fetchCurrencyApi(url) {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`currency-api: HTTP ${res.status}`);
    const json = await res.json();
    if (!json || typeof json.eur !== 'object' || json.eur === null || !json.date) {
      throw new Error('currency-api: неожиданный ответ');
    }
    return json;
  }

  async function loadExtra() {
    let json;
    let lastErr;
    for (const url of CURRENCY_API_URLS) {
      try {
        json = await fetchCurrencyApi(url);
        break;
      } catch (err) {
        lastErr = err;
      }
    }
    if (!json) throw lastErr;
    const rates = {};
    const sampleCodes = new Set();
    for (const code of EXTRA_CURRENCIES) {
      const v = json.eur[code.toLowerCase()];
      if (Number.isFinite(v) && v > 0) {
        rates[code] = v;
      } else {
        // Отдельная валюта не пришла — только она уходит на учебное значение.
        rates[code] = SAMPLE_RATES[code];
        sampleCodes.add(code);
      }
    }
    if (sampleCodes.size) {
      console.warn(`[rates] currency-api не вернул ${[...sampleCodes].join(', ')}, использую учебные значения`);
    }
    return { source: 'live', date: json.date, rates, sampleCodes };
  }

  // Кэш и защита от параллельных одинаковых запросов для одного провайдера.
  function cached(name, load, fallback) {
    let cache = null;
    let inflight = null;
    return async function get() {
      if (!live) {
        cache ??= { at: Date.now(), ...fallback() };
        return cache;
      }
      // Если провайдер упал и мы на учебных курсах, пробуем снова уже через минуту.
      const ttl = cache?.source === 'sample' ? RETRY_MS : CACHE_MS;
      if (cache && Date.now() - cache.at < ttl) return cache;
      inflight ??= (async () => {
        let data;
        try {
          data = await load();
        } catch (err) {
          console.warn(`[rates] ${name} недоступен (${err.message}), использую учебные курсы`);
          data = fallback();
        }
        cache = { at: Date.now(), ...data };
        return cache;
      })().finally(() => {
        inflight = null;
      });
      return inflight;
    };
  }

  const ecbSnapshot = cached('ЕЦБ (frankfurter)', loadEcb, sampleEcb);
  const extraSnapshot = cached('currency-api', loadExtra, sampleExtra);

  async function snapshots() {
    const [ecb, extra] = await Promise.all([ecbSnapshot(), extraSnapshot()]);
    return { ecb, extra };
  }

  // Данные по одной валюте: { value, source, date, provider: 'ecb'|'currency-api'|'sample' }.
  function entry({ ecb, extra }, code) {
    const snap = EXTRA_SET.has(code) ? extra : ecb;
    const value = snap.rates[code];
    if (value === undefined) return undefined;
    const provider = EXTRA_SET.has(code) ? 'currency-api' : 'ecb';
    if (snap.source === 'sample' || snap.sampleCodes.has(code)) {
      return { value, source: 'sample', date: 'sample', provider: 'sample' };
    }
    return { value, source: 'live', date: snap.date, provider };
  }

  function sampleCodesOf({ ecb, extra }) {
    const codes = [...ecb.sampleCodes, ...extra.sampleCodes].filter((c) => c !== 'EUR');
    return codes.sort();
  }

  return {
    // { currencies: string[], date, source: 'live'|'sample',
    //   providers: { ecb: { source, date }, 'currency-api': { source, date } }, sampleCurrencies: string[] }
    async currencies() {
      const snaps = await snapshots();
      const { ecb, extra } = snaps;
      const sampleCurrencies = sampleCodesOf(snaps);
      const allLive = ecb.source === 'live' && extra.source === 'live' && sampleCurrencies.length === 0;
      const currencies = [...new Set([...Object.keys(ecb.rates), ...Object.keys(extra.rates)])].sort();
      return {
        currencies,
        date: allLive ? minDate(ecb.date, extra.date) : 'sample',
        source: allLive ? 'live' : 'sample',
        providers: {
          ecb: { source: ecb.source, date: ecb.date },
          'currency-api': { source: extra.source, date: extra.date },
        },
        sampleCurrencies,
      };
    },

    // Курс from -> to через EUR (кросс-курс).
    // { rate, date, source: 'live'|'sample', provider: 'ecb'|'currency-api'|'mixed'|'sample' }
    async rate(from, to) {
      const snaps = await snapshots();
      const a = entry(snaps, from);
      const b = entry(snaps, to);
      if (a === undefined) throw new UnknownCurrencyError(from);
      if (b === undefined) throw new UnknownCurrencyError(to);
      const rate = b.value / a.value;

      // EUR — общая база: в паре с другой валютой статус определяет вторая валюта.
      let parts;
      if (from === 'EUR' && to === 'EUR') {
        const c = entry(snaps, 'EUR');
        parts = c.source === 'live' ? [c] : [];
        if (!parts.length && snaps.extra.source === 'live') {
          parts = [{ source: 'live', date: snaps.extra.date, provider: 'currency-api' }];
        }
        if (!parts.length) parts = [c];
      } else {
        parts = [a, b].filter((_, i) => (i === 0 ? from : to) !== 'EUR');
      }

      if (parts.some((p) => p.source === 'sample')) {
        return { rate, date: 'sample', source: 'sample', provider: 'sample' };
      }
      const providers = new Set(parts.map((p) => p.provider));
      const provider = providers.size > 1 ? 'mixed' : [...providers][0];
      const date = parts.map((p) => p.date).reduce(minDate);
      return { rate, date, source: 'live', provider };
    },

    // { amount, from, to, rate, result, date, source, provider }
    async convert(amount, from, to) {
      const { rate, date, source, provider } = await this.rate(from, to);
      return { amount, from, to, rate, result: round(amount * rate, 4), date, source, provider };
    },
  };
}

export class UnknownCurrencyError extends Error {
  constructor(code) {
    super(`Неизвестная валюта: ${code}`);
    this.code = code;
    this.status = 400;
  }
}

// Более ранняя из двух дат в формате YYYY-MM-DD.
function minDate(a, b) {
  return a <= b ? a : b;
}

function round(n, digits) {
  const k = 10 ** digits;
  return Math.round(n * k) / k;
}
