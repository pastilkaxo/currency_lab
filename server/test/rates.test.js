import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRatesProvider, EXTRA_CURRENCIES, CURRENCY_API_URLS, UnknownCurrencyError } from '../src/rates.js';

// Тесты без сети: fetchImpl подменяется.

const ECB = { date: '2026-12-22', rates: { USD: 1.05, GBP: 0.83, JPY: 162, PLN: 4.3 } };

function extraBody(overrides = {}) {
  const eur = {
    rub: 98.1, kzt: 545.2, byn: 3.45, uah: 44.1, uzs: 13500, amd: 410, gel: 2.9, azn: 1.78, kgs: 91,
    tjs: 11.4, mdl: 19.3, aed: 3.85, sar: 3.93, egp: 52, vnd: 27000, ars: 1050, twd: 34.1,
    // Лишние коды должны игнорироваться, в т.ч. дубли валют ЕЦБ.
    usd: 9999, btc: 0.00001, xyz: 1,
  };
  return { date: '2026-12-23', eur: { ...eur, ...overrides } };
}

const json = (body) => ({ ok: true, status: 200, json: async () => body });
const fail = (status = 503) => ({ ok: false, status, json: async () => ({}) });

// opts: ecb, primary, fallback — 'ok' | 'fail' | 'throw' | объект тела
function fakeFetch({ ecb = 'ok', primary = 'ok', fallback = 'ok', extra = extraBody() } = {}) {
  const calls = [];
  const respond = (mode, body) => {
    if (mode === 'throw') throw new TypeError('fetch failed');
    if (mode === 'fail') return fail();
    return json(typeof mode === 'object' ? mode : body);
  };
  const impl = async (url) => {
    calls.push(url);
    if (url.startsWith('https://api.frankfurter.app')) return respond(ecb, ECB);
    if (url === CURRENCY_API_URLS[0]) return respond(primary, extra);
    if (url === CURRENCY_API_URLS[1]) return respond(fallback, extra);
    throw new Error(`неожиданный адрес ${url}`);
  };
  impl.calls = calls;
  return impl;
}

// Не засоряем вывод тестов предупреждениями о деградации.
const quiet = async (fn) => {
  const warn = console.warn;
  console.warn = () => {};
  try {
    return await fn();
  } finally {
    console.warn = warn;
  }
};

test('оба источника live: есть все EXTRA и валюты ЕЦБ, лишние коды отброшены', async () => {
  const rates = createRatesProvider({ source: 'live', fetchImpl: fakeFetch() });
  const c = await rates.currencies();
  for (const code of [...EXTRA_CURRENCIES, 'EUR', 'USD', 'GBP', 'JPY', 'PLN']) assert.ok(c.currencies.includes(code), code);
  assert.ok(!c.currencies.includes('BTC'));
  assert.ok(!c.currencies.includes('XYZ'));
  assert.equal(c.source, 'live');
  assert.equal(c.date, '2026-12-22');
  assert.deepEqual(c.providers, {
    ecb: { source: 'live', date: '2026-12-22' },
    'currency-api': { source: 'live', date: '2026-12-23' },
  });
  assert.deepEqual(c.sampleCurrencies, []);
  assert.deepEqual(c.currencies, [...c.currencies].sort());
});

test('provider: ecb, currency-api, mixed и даты', async () => {
  const rates = createRatesProvider({ source: 'live', fetchImpl: fakeFetch() });

  const usdRub = await rates.rate('USD', 'RUB');
  assert.equal(usdRub.rate, 98.1 / 1.05, 'USD курс берётся у ЕЦБ, а не из currency-api');
  assert.equal(usdRub.source, 'live');
  assert.equal(usdRub.provider, 'mixed');
  assert.equal(usdRub.date, '2026-12-22', 'у кросс-курса — более ранняя дата');

  const rubKzt = await rates.rate('RUB', 'KZT');
  assert.equal(rubKzt.provider, 'currency-api');
  assert.equal(rubKzt.date, '2026-12-23');
  assert.equal(rubKzt.rate, 545.2 / 98.1);

  const usdGbp = await rates.rate('USD', 'GBP');
  assert.equal(usdGbp.provider, 'ecb');
  assert.equal(usdGbp.date, '2026-12-22');

  const eurRub = await rates.rate('EUR', 'RUB');
  assert.equal(eurRub.provider, 'currency-api');
  assert.equal(eurRub.rate, 98.1);

  const eurUsd = await rates.rate('EUR', 'USD');
  assert.equal(eurUsd.provider, 'ecb');

  const conv = await rates.convert(100, 'USD', 'RUB');
  assert.equal(conv.provider, 'mixed');
  assert.equal(conv.source, 'live');
  assert.equal(conv.result, Math.round(100 * (98.1 / 1.05) * 1e4) / 1e4);
});

test('ЕЦБ live, currency-api недоступен по обоим адресам: EXTRA на учебных значениях', async () => {
  const fetchImpl = fakeFetch({ primary: 'fail', fallback: 'throw' });
  const rates = createRatesProvider({ source: 'live', fetchImpl });
  await quiet(async () => {
    const usdGbp = await rates.rate('USD', 'GBP');
    assert.equal(usdGbp.source, 'live');
    assert.equal(usdGbp.provider, 'ecb');

    const usdRub = await rates.rate('USD', 'RUB');
    assert.equal(usdRub.source, 'sample');
    assert.equal(usdRub.provider, 'sample');
    assert.equal(usdRub.date, 'sample');

    const eurRub = await rates.rate('EUR', 'RUB');
    assert.equal(eurRub.provider, 'sample');

    const c = await rates.currencies();
    assert.equal(c.source, 'sample');
    assert.equal(c.providers['currency-api'].source, 'sample');
    assert.equal(c.providers.ecb.source, 'live');
    assert.deepEqual(c.sampleCurrencies, [...EXTRA_CURRENCIES].sort());
    assert.equal(c.sampleCurrencies.length, 17);
    assert.ok(!c.sampleCurrencies.includes('USD'));
  });
  assert.ok(fetchImpl.calls.includes(CURRENCY_API_URLS[0]));
  assert.ok(fetchImpl.calls.includes(CURRENCY_API_URLS[1]));
});

test('основной адрес currency-api недоступен, запасной работает: EXTRA остаются live', async () => {
  const rates = createRatesProvider({ source: 'live', fetchImpl: fakeFetch({ primary: 'throw' }) });
  const r = await rates.rate('RUB', 'KZT');
  assert.equal(r.source, 'live');
  assert.equal(r.provider, 'currency-api');
  const c = await rates.currencies();
  assert.equal(c.source, 'live');
  assert.deepEqual(c.sampleCurrencies, []);
});

test('ЕЦБ недоступен: валюты ЕЦБ учебные, EXTRA остаются live', async () => {
  const rates = createRatesProvider({ source: 'live', fetchImpl: fakeFetch({ ecb: 'fail' }) });
  await quiet(async () => {
    const usdRub = await rates.rate('USD', 'RUB');
    assert.equal(usdRub.source, 'sample');
    assert.equal(usdRub.provider, 'sample');

    const rubKzt = await rates.rate('RUB', 'KZT');
    assert.equal(rubKzt.source, 'live');
    assert.equal(rubKzt.provider, 'currency-api');

    const eurRub = await rates.rate('EUR', 'RUB');
    assert.equal(eurRub.source, 'live');

    const c = await rates.currencies();
    assert.equal(c.source, 'sample');
    assert.equal(c.providers.ecb.source, 'sample');
    assert.equal(c.providers['currency-api'].source, 'live');
    assert.ok(c.sampleCurrencies.includes('USD'));
    assert.ok(!c.sampleCurrencies.includes('EUR'));
    assert.ok(!c.sampleCurrencies.includes('RUB'));
    await assert.rejects(rates.rate('USD', 'PLN'), UnknownCurrencyError, 'без ЕЦБ валюты вне учебной таблицы недоступны');
  });
});

test('currency-api не вернул одну валюту: только она учебная', async () => {
  const extra = extraBody();
  delete extra.eur.kzt;
  const rates = createRatesProvider({ source: 'live', fetchImpl: fakeFetch({ extra }) });
  await quiet(async () => {
    const kzt = await rates.rate('USD', 'KZT');
    assert.equal(kzt.source, 'sample');
    assert.equal(kzt.provider, 'sample');
    const rub = await rates.rate('USD', 'RUB');
    assert.equal(rub.source, 'live');
    const c = await rates.currencies();
    assert.deepEqual(c.sampleCurrencies, ['KZT']);
    assert.equal(c.source, 'sample', 'учебные данные не выдаются за настоящие');
    assert.ok(c.currencies.includes('KZT'));
  });
});

test('sample-режим: всё учебное, сеть не трогается', async () => {
  const fetchImpl = async () => {
    throw new Error('сеть в sample-режиме не нужна');
  };
  const rates = createRatesProvider({ source: 'sample', fetchImpl });
  for (const [from, to] of [['USD', 'EUR'], ['USD', 'RUB'], ['RUB', 'KZT'], ['EUR', 'EUR']]) {
    const r = await rates.rate(from, to);
    assert.equal(r.source, 'sample', `${from}->${to}`);
    assert.equal(r.provider, 'sample', `${from}->${to}`);
    assert.equal(r.date, 'sample');
  }
  const conv = await rates.convert(100, 'USD', 'EUR');
  assert.equal(conv.result, 90.9091);
  const c = await rates.currencies();
  assert.equal(c.source, 'sample');
  for (const code of EXTRA_CURRENCIES) assert.ok(c.currencies.includes(code), code);
  assert.deepEqual(c.sampleCurrencies, c.currencies.filter((x) => x !== 'EUR'));
  assert.deepEqual(c.providers, {
    ecb: { source: 'sample', date: 'sample' },
    'currency-api': { source: 'sample', date: 'sample' },
  });
});

test('кэш: повторные запросы не ходят в сеть', async () => {
  const fetchImpl = fakeFetch();
  const rates = createRatesProvider({ source: 'live', fetchImpl });
  await Promise.all([rates.rate('USD', 'RUB'), rates.currencies(), rates.rate('RUB', 'KZT')]);
  await rates.rate('GBP', 'AMD');
  assert.equal(fetchImpl.calls.length, 2);
});

test('неизвестная валюта — понятная ошибка', async () => {
  const rates = createRatesProvider({ source: 'live', fetchImpl: fakeFetch() });
  await assert.rejects(rates.rate('USD', 'XYZ'), /XYZ/);
  await assert.rejects(rates.rate('BTC', 'USD'), UnknownCurrencyError);
});
