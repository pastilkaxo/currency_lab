import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { createDb } from '../src/db.js';
import { createRatesProvider } from '../src/rates.js';
import { createHistoryProvider, sampleDates, addDays, daysBetween } from '../src/history.js';

// Тесты без сети: fetchImpl подменяется, часы фиксированы.
const TODAY = '2026-12-23'; // среда
const now = () => new Date(`${TODAY}T12:00:00Z`);

const json = (body) => ({ ok: true, status: 200, json: async () => body });
const fail = (status = 503) => ({ ok: false, status, json: async () => ({}) });

const isWeekend = (iso) => [0, 6].includes(new Date(`${iso}T00:00:00Z`).getUTCDay());

// ecb / primary / fallback: 'ok' | 'fail' | 'throw' | 404; extraRates(date) — тело eur по дате.
function fakeFetch({ ecb = 'ok', primary = 'ok', fallback = 'ok', usd = 1.1, rub = 99, missing = {} } = {}) {
  const calls = { ecb: [], primary: [], fallback: [], all: [] };
  const respond = (mode, body) => {
    if (mode === 'throw') throw new TypeError('fetch failed');
    if (mode === 'fail') return fail();
    if (typeof mode === 'number') return fail(mode);
    return json(body);
  };
  const extraBody = (date) => {
    const eur = { rub, kzt: 560, usd: 9999 };
    for (const c of missing[date] ?? []) delete eur[c];
    return { date, eur };
  };
  const impl = async (url) => {
    calls.all.push(url);
    let m = url.match(/^https:\/\/api\.frankfurter\.app\/(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})\?from=EUR&to=(.+)$/);
    if (m) {
      calls.ecb.push(url);
      const [, start, end, to] = m;
      const rates = {};
      for (let d = start; d <= end; d = addDays(d, 1)) {
        if (isWeekend(d)) continue;
        rates[d] = {};
        for (const c of to.split(',')) rates[d][c] = c === 'USD' ? usd : c === 'GBP' ? 0.85 : 7.9;
      }
      return respond(ecb, { amount: 1, base: 'EUR', start_date: start, end_date: end, rates });
    }
    m = url.match(/^https:\/\/cdn\.jsdelivr\.net\/npm\/@fawazahmed0\/currency-api@(\d{4}-\d{2}-\d{2})\/v1\/currencies\/eur\.json$/);
    if (m) {
      calls.primary.push(url);
      return respond(primary, extraBody(m[1]));
    }
    m = url.match(/^https:\/\/(\d{4}-\d{2}-\d{2})\.currency-api\.pages\.dev\/v1\/currencies\/eur\.json$/);
    if (m) {
      calls.fallback.push(url);
      return respond(fallback, extraBody(m[1]));
    }
    throw new Error(`неожиданный адрес ${url}`);
  };
  impl.calls = calls;
  return impl;
}

const liveProvider = (opts) => {
  const fetchImpl = fakeFetch(opts);
  return { provider: createHistoryProvider({ source: 'live', fetchImpl, now }), fetchImpl };
};

const sorted = (points) => points.every((p, i) => i === 0 || points[i - 1].date < p.date);

// --- HTTP: вход и проверка параметров ---

let server;
let base;
let token;

before(async () => {
  const rates = createRatesProvider({ source: 'sample' });
  const app = createApp({
    db: createDb(':memory:'),
    rates,
    history: createHistoryProvider({ source: 'sample', rates, now }),
    jwtSecret: 'test-secret',
  });
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${server.address().port}/api`;
  const res = await fetch(`${base}/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'stats@test.dev', name: 'Тест', password: 'password123' }),
  });
  token = (await res.json()).token;
});

after(() => server.close());

async function get(query, { auth = true } = {}) {
  const res = await fetch(`${base}/rates/history?${query}`, {
    headers: auth ? { authorization: `Bearer ${token}` } : {},
  });
  return { status: res.status, body: await res.json() };
}

test('без входа /rates/history доступен гостю (spec 006)', async () => {
  const r = await get('from=USD&to=EUR&period=30d', { auth: false });
  assert.equal(r.status, 200);
  assert.equal(r.body.source, 'sample');
  assert.ok(r.body.points.length > 0);
});

test('sample: from=USD, to=EUR,RUB, 30d — учебный ряд за 30 дней', async () => {
  const r = await get('from=USD&to=EUR%2CRUB&period=30d');
  assert.equal(r.status, 200);
  assert.equal(r.body.source, 'sample');
  assert.equal(r.body.from, 'USD');
  assert.deepEqual(r.body.to, ['EUR', 'RUB']);
  assert.equal(r.body.end, TODAY);
  assert.equal(daysBetween(r.body.start, r.body.end), 30);
  assert.deepEqual(r.body.providers, { EUR: 'sample', RUB: 'sample' });
  assert.ok(r.body.points.length > 0);
  assert.ok(sorted(r.body.points));
  for (const p of r.body.points) {
    assert.ok(p.date >= r.body.start && p.date <= r.body.end);
    assert.deepEqual(Object.keys(p.rates).sort(), ['EUR', 'RUB']);
    assert.ok(p.rates.EUR > 0 && p.rates.RUB > 0);
  }
});

test('sample: одинаковые запросы дают одинаковые точки', async () => {
  const a = await get('from=USD&to=EUR,RUB&start=2026-01-01&end=2026-06-30');
  const b = await get('from=USD&to=EUR,RUB&start=2026-01-01&end=2026-06-30');
  assert.equal(a.status, 200);
  assert.deepEqual(a.body.points, b.body.points);
  // Отдельный экземпляр провайдера — тот же ряд (детерминированно, без случайности).
  const other = createHistoryProvider({ source: 'sample', now });
  const c = await other.history({ from: 'USD', to: ['EUR', 'RUB'], start: '2026-01-01', end: '2026-06-30' });
  assert.deepEqual(c.points, a.body.points);
  assert.ok(a.body.points.length <= 60);
});

test('to: регистр, пробелы и дубликаты нормализуются', async () => {
  const r = await get('from=usd&to=eur,%20rub,EUR&period=7d');
  assert.equal(r.status, 200);
  assert.equal(r.body.from, 'USD');
  assert.deepEqual(r.body.to, ['EUR', 'RUB']);
});

test('ошибки 400 с русским текстом', async () => {
  const cases = [
    ['from=USD&to=EUR,GBP,CHF,JPY,CNY,RUB&period=30d', /не больше 5/],
    ['from=USD&to=USD,EUR&period=30d', /Исходная валюта/],
    ['from=USD&to=EUR&start=2026-06-01&end=2026-05-01', /позже/],
    ['from=USD&to=EUR&start=2026-12-01&end=2026-12-24', /будущем/],
    ['from=USD&to=EUR&start=2025-11-01&end=2026-12-05', /366/],
    ['from=USD&to=RUB&start=2024-01-01&end=2024-06-01', /2024-03-06/],
    ['from=USD&to=XXX&period=30d', /Неизвестная валюта: XXX/],
    ['from=QQQ&to=EUR&period=30d', /Неизвестная валюта: QQQ/],
    ['from=USD&to=EUR&period=2w', /Период/],
    ['from=USD&to=EUR&period=30d&start=2026-12-01', /не одновременно/],
    ['from=USD&to=EUR', /Укажите период/],
    ['from=USD&to=EUR&start=2026-12-01', /обе даты/],
    ['from=USD&to=EUR&start=2026-02-30&end=2026-03-10', /ГГГГ-ММ-ДД/],
    ['to=EUR&period=30d', /from/],
    ['from=USD&period=30d', /to/],
    ['from=USD&to=,&period=30d', /от 1 до 5/],
    ['from=US1&to=EUR&period=30d', /три латинские буквы/],
  ];
  for (const [query, re] of cases) {
    const r = await get(query);
    assert.equal(r.status, 400, query);
    assert.match(r.body.error, re, query);
    assert.match(r.body.error, /[а-яА-Я]/, `${query}: текст по-русски`);
  }
});

test('неверный формат дат — только сообщение о формате, без перекрёстных проверок', async () => {
  const cases = [
    ['from=USD&to=EUR&start=2026/01/01&end=2026/02/01', ['start', 'end']],
    ['from=USD&to=EUR&start=2026-01-01&end=2026/02/01', ['end']],
    ['from=USD&to=EUR&start=2026-13-45&end=2026-02-01', ['start']],
    ['from=USD&to=RUB&start=01.01.2024&end=2024-02-01', ['start']],
  ];
  for (const [query, bad] of cases) {
    const r = await get(query);
    assert.equal(r.status, 400, query);
    for (const name of bad) assert.match(r.body.error, new RegExp(`«${name}».*ГГГГ-ММ-ДД`), query);
    assert.doesNotMatch(r.body.error, /будущем|позже|дней|начиная с/, query);
  }
  // Неверный код валюты тоже не тянет за собой перекрёстные проверки дат.
  const r = await get('from=US1&to=EUR&start=2026-12-01&end=2026-12-24');
  assert.equal(r.status, 400);
  assert.match(r.body.error, /три латинские буквы/);
  assert.doesNotMatch(r.body.error, /будущем/);
});

test('createApp без history (обратная совместимость) обслуживает /rates/history', async () => {
  const app = createApp({ db: createDb(':memory:'), rates: createRatesProvider({ source: 'sample' }), jwtSecret: 's' });
  const srv = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  try {
    const url = `http://127.0.0.1:${srv.address().port}/api`;
    const reg = await fetch(`${url}/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'b@test.dev', name: 'Б', password: 'password123' }),
    });
    const { token: t } = await reg.json();
    const res = await fetch(`${url}/rates/history?from=EUR&to=USD&period=7d`, { headers: { authorization: `Bearer ${t}` } });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).source, 'sample');
  } finally {
    srv.close();
  }
});

// --- Провайдер с подменённой сетью ---

test('RATES_SOURCE=sample: сеть не трогается', async () => {
  const fetchImpl = fakeFetch();
  const p = createHistoryProvider({ source: 'sample', fetchImpl, now });
  const r = await p.history({ from: 'USD', to: ['EUR', 'RUB'], period: '1y' });
  assert.equal(r.source, 'sample');
  assert.equal(fetchImpl.calls.all.length, 0);
});

test('валюты ЕЦБ: ровно один запрос к frankfurter, даты — рабочие дни ЕЦБ', async () => {
  const { provider, fetchImpl } = liveProvider();
  const r = await provider.history({ from: 'USD', to: ['EUR', 'GBP'], period: '30d' });
  assert.equal(fetchImpl.calls.ecb.length, 1);
  assert.equal(fetchImpl.calls.all.length, 1);
  assert.match(fetchImpl.calls.ecb[0], /\/2026-11-23\.\.2026-12-23\?from=EUR&to=USD,GBP$/);
  assert.equal(r.source, 'live');
  assert.deepEqual(r.providers, { EUR: 'ecb', GBP: 'ecb' });
  assert.ok(sorted(r.points));
  assert.ok(r.points.every((p) => !isWeekend(p.date)));
  assert.equal(r.points[0].rates.EUR, Number((1 / 1.1).toPrecision(6)));
  assert.equal(r.points[0].rates.GBP, Number((0.85 / 1.1).toPrecision(6)));

  // Повторный запрос — из кэша.
  await provider.history({ from: 'USD', to: ['EUR', 'GBP'], period: '30d' });
  assert.equal(fetchImpl.calls.all.length, 1);
});

test('пересчёт через EUR: eur.usd = 1.1, eur.rub = 99 → USD→RUB = 90', async () => {
  const { provider } = liveProvider({ usd: 1.1, rub: 99 });
  const r = await provider.history({ from: 'USD', to: ['RUB'], start: '2026-12-14', end: '2026-12-18' });
  assert.equal(r.source, 'live');
  assert.deepEqual(r.providers, { RUB: 'mixed' });
  assert.equal(r.points.length, 5);
  for (const p of r.points) assert.equal(p.rates.RUB, 90);
});

test('ЕЦБ + EXTRA: даты — выборка EXTRA, ЕЦБ за ближайший предыдущий рабочий день', async () => {
  const { provider, fetchImpl } = liveProvider();
  // 2026-12-12/13 — выходные: значение ЕЦБ берётся за пятницу 2026-12-11.
  const r = await provider.history({ from: 'GBP', to: ['USD', 'RUB', 'EUR'], start: '2026-12-12', end: '2026-12-16' });
  assert.equal(r.source, 'live');
  assert.deepEqual(r.providers, { USD: 'ecb', RUB: 'mixed', EUR: 'ecb' });
  assert.deepEqual(r.points.map((p) => p.date), ['2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16']);
  for (const p of r.points) {
    assert.equal(p.rates.USD, Number((1.1 / 0.85).toPrecision(6)));
    assert.equal(p.rates.RUB, Number((99 / 0.85).toPrecision(6)));
  }
  assert.equal(fetchImpl.calls.ecb.length, 1);
  // ЕЦБ запрошен с запасом до начала диапазона.
  assert.match(fetchImpl.calls.ecb[0], /\/2026-12-05\.\.2026-12-16\?/);
  assert.equal(fetchImpl.calls.primary.length, 5);
});

test('только EXTRA и EUR: frankfurter не запрашивается', async () => {
  const { provider, fetchImpl } = liveProvider();
  const r = await provider.history({ from: 'EUR', to: ['RUB', 'KZT'], start: '2026-12-01', end: '2026-12-03' });
  assert.equal(fetchImpl.calls.ecb.length, 0);
  assert.deepEqual(r.providers, { RUB: 'currency-api', KZT: 'currency-api' });
  assert.deepEqual(r.points[0].rates, { RUB: 99, KZT: 560 });
});

test('1 год с EXTRA: не больше 60 запросов к currency-api, повторно — без сети', async () => {
  const { provider, fetchImpl } = liveProvider();
  const r = await provider.history({ from: 'USD', to: ['EUR', 'RUB'], period: '1y' });
  assert.equal(r.source, 'live');
  assert.equal(fetchImpl.calls.primary.length, 60);
  assert.equal(fetchImpl.calls.ecb.length, 1);
  assert.equal(r.points.length, 60);
  assert.equal(r.points[0].date, r.start);
  assert.equal(r.points.at(-1).date, r.end);
  assert.ok(sorted(r.points));

  const before = fetchImpl.calls.all.length;
  const again = await provider.history({ from: 'USD', to: ['EUR', 'RUB'], period: '1y' });
  assert.equal(fetchImpl.calls.all.length, before, 'повтор тех же дат не ходит в сеть');
  assert.deepEqual(again.points, r.points);
});

test('не больше 6 параллельных запросов к currency-api', async () => {
  let active = 0;
  let peak = 0;
  const inner = fakeFetch();
  const fetchImpl = async (url) => {
    active++;
    peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, 2));
    try {
      return await inner(url);
    } finally {
      active--;
    }
  };
  const p = createHistoryProvider({ source: 'live', fetchImpl, now });
  await p.history({ from: 'EUR', to: ['RUB'], start: '2026-10-01', end: '2026-11-15' });
  assert.ok(peak <= 6, `пик ${peak}`);
});

test('выборка дат: ≤ 60 — каждый день, иначе 60 равномерных, включая start и end', () => {
  assert.equal(sampleDates('2026-01-01', '2026-03-01').length, 60);
  const big = sampleDates('2025-12-23', '2026-12-23');
  assert.equal(big.length, 60);
  assert.equal(big[0], '2025-12-23');
  assert.equal(big.at(-1), '2026-12-23');
  assert.equal(new Set(big).size, 60);
});

test('основной адрес currency-api недоступен, запасной работает → live', async () => {
  const { provider, fetchImpl } = liveProvider({ primary: 'throw' });
  const r = await provider.history({ from: 'USD', to: ['EUR', 'RUB'], start: '2026-12-01', end: '2026-12-05' });
  assert.equal(r.source, 'live');
  assert.equal(fetchImpl.calls.fallback.length, 5);
  assert.match(fetchImpl.calls.fallback[0], /^https:\/\/2026-12-01\.currency-api\.pages\.dev\//);
  assert.equal(r.points[0].rates.RUB, 90);
});

test('currency-api недоступен по обоим адресам (ЕЦБ работает) → весь ответ учебный', async () => {
  const { provider } = liveProvider({ primary: 'fail', fallback: 'throw' });
  const q = { from: 'USD', to: ['EUR', 'RUB'], start: '2026-12-01', end: '2026-12-05' };
  const r = await provider.history(q);
  assert.equal(r.source, 'sample');
  assert.deepEqual(r.providers, { EUR: 'sample', RUB: 'sample' });
  // Тот же учебный ряд, что и в sample-режиме: никакого смешения с live.
  const s = await createHistoryProvider({ source: 'sample', now }).history(q);
  assert.deepEqual(r.points, s.points);
});

test('ЕЦБ недоступен → весь ответ учебный', async () => {
  const { provider } = liveProvider({ ecb: 'fail' });
  const r = await provider.history({ from: 'USD', to: ['EUR', 'RUB'], period: '7d' });
  assert.equal(r.source, 'sample');
  assert.ok(Object.values(r.providers).every((v) => v === 'sample'));
});

test('нет данных на дату — null; ещё не опубликованный сегодняшний день — null, не сбой', async () => {
  const fetchImpl = fakeFetch({ missing: { '2026-12-02': ['rub'] } });
  const p = createHistoryProvider({ source: 'live', fetchImpl, now });
  const r = await p.history({ from: 'EUR', to: ['RUB', 'KZT'], start: '2026-12-01', end: '2026-12-03' });
  assert.equal(r.source, 'live');
  assert.equal(r.points[1].rates.RUB, null);
  assert.equal(r.points[1].rates.KZT, 560);

  // Курсы за сегодня ещё не выложены (404 по обоим адресам).
  const f2 = fakeFetch();
  const wrapped = async (url) => (url.includes('currency-api') && url.includes(TODAY) ? fail(404) : f2(url));
  const p2 = createHistoryProvider({ source: 'live', fetchImpl: wrapped, now });
  const r2 = await p2.history({ from: 'USD', to: ['RUB'], start: '2026-12-20', end: TODAY });
  assert.equal(r2.source, 'live');
  assert.equal(r2.points.at(-1).date, TODAY);
  assert.equal(r2.points.at(-1).rates.RUB, null);
  assert.equal(r2.points[0].rates.RUB, 90);
});

test('пропуск в архиве currency-api (404 по обоим адресам) — null на эту дату, ответ live', async () => {
  const inner = fakeFetch();
  const fetchImpl = async (url) => (url.includes('currency-api') && url.includes('2026-12-02') ? fail(404) : inner(url));
  const p = createHistoryProvider({ source: 'live', fetchImpl, now });
  const r = await p.history({ from: 'USD', to: ['EUR', 'RUB'], start: '2026-12-01', end: '2026-12-03' });
  assert.equal(r.source, 'live');
  assert.equal(r.points[1].rates.RUB, null);
  assert.equal(r.points[1].rates.EUR, Number((1 / 1.1).toPrecision(6)));
  assert.equal(r.points[0].rates.RUB, 90);
});

test('currency-api отвечает 404 на все даты → весь ответ учебный', async () => {
  const { provider } = liveProvider({ primary: 404, fallback: 404 });
  const r = await provider.history({ from: 'USD', to: ['RUB'], start: '2026-12-01', end: '2026-12-03' });
  assert.equal(r.source, 'sample');
});
