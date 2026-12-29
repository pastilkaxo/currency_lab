// Курсы покупки и продажи NBP — таблица C Национального банка Польши (specs/008-bank-rates.md).
// https://api.nbp.pl — бесплатно, без ключа, обновляется раз в рабочий день.
// bid — по этому курсу покупают у клиента валюту, ask — продают её клиенту. Котировка в PLN за 1 единицу.

export const NBP_URL = 'https://api.nbp.pl/api/exchangerates/tables/C/?format=json';

// Валюты таблицы C (без XDR — это расчётная единица МВФ, наличных нет).
export const NBP_CURRENCIES = Object.freeze(['EUR', 'USD', 'CHF', 'GBP', 'CZK', 'DKK', 'NOK', 'SEK', 'HUF', 'JPY', 'CAD', 'AUD']);
const NBP_SET = new Set(NBP_CURRENCIES);

// Учебная таблица — показывается только с пометкой «учебные», если NBP недоступен или RATES_SOURCE=sample.
export const SAMPLE_NBP = Object.freeze({
  EUR: { bid: 4.2, ask: 4.29 },
  USD: { bid: 3.82, ask: 3.9 },
  CHF: { bid: 4.42, ask: 4.51 },
  GBP: { bid: 4.94, ask: 5.04 },
  CZK: { bid: 0.168, ask: 0.1714 },
  DKK: { bid: 0.563, ask: 0.5744 },
  NOK: { bid: 0.357, ask: 0.3642 },
  SEK: { bid: 0.366, ask: 0.3734 },
  HUF: { bid: 0.0106, ask: 0.010814 },
  JPY: { bid: 0.0254, ask: 0.025914 },
  CAD: { bid: 2.78, ask: 2.836 },
  AUD: { bid: 2.5, ask: 2.55 },
});

const CACHE_MS = 60 * 60 * 1000;
const RETRY_MS = 60 * 1000;
const TIMEOUT_MS = 5000;

const sample = () => ({ source: 'sample', date: 'sample', rates: structuredClone(SAMPLE_NBP) });

export function createNbpProvider({ source = 'live', fetchImpl = fetch } = {}) {
  const live = source === 'live';
  let cache = null;
  let inflight = null;

  async function load() {
    const res = await fetchImpl(NBP_URL, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`NBP: HTTP ${res.status}`);
    const [table] = await res.json();
    const rates = {};
    for (const r of table?.rates ?? []) {
      if (NBP_SET.has(r.code) && r.bid > 0 && r.ask > 0) rates[r.code] = { bid: r.bid, ask: r.ask };
    }
    if (!Object.keys(rates).length || !table.effectiveDate) throw new Error('NBP: пустая таблица');
    return { source: 'live', date: table.effectiveDate, rates };
  }

  // { source: 'live'|'sample', date, rates: { CODE: { bid, ask } } }
  async function table() {
    if (!live) {
      cache ??= { at: Date.now(), ...sample() };
      return cache;
    }
    const ttl = cache?.source === 'sample' ? RETRY_MS : CACHE_MS;
    if (cache && Date.now() - cache.at < ttl) return cache;
    inflight ??= (async () => {
      let data;
      try {
        data = await load();
      } catch (err) {
        console.warn(`[nbp] таблица C недоступна (${err.message}), использую учебные курсы`);
        data = sample();
      }
      cache = { at: Date.now(), ...data };
      return cache;
    })().finally(() => {
      inflight = null;
    });
    return inflight;
  }

  return { table };
}
