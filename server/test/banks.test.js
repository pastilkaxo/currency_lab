// Курсы польских банков (specs/008-bank-rates.md).

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { createApp } from '../src/app.js';
import { createDb } from '../src/db.js';
import { createRatesProvider } from '../src/rates.js';
import { createNbpProvider, NBP_URL, SAMPLE_NBP } from '../src/nbp.js';

let server;
let base;
let adminToken;
let userToken;

before(async () => {
  const db = createDb(':memory:');
  db.ensureAdmin({ email: 'admin@test.dev', passwordHash: await bcrypt.hash('admin-pass-1', 4) });
  const app = createApp({
    db,
    rates: createRatesProvider({ source: 'sample' }),
    nbp: createNbpProvider({ source: 'sample' }),
    jwtSecret: 'test-secret',
  });
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${server.address().port}/api`;
  adminToken = (await call('/auth/login', { method: 'POST', body: { email: 'admin@test.dev', password: 'admin-pass-1' } })).body.token;
  userToken = (await call('/auth/register', { method: 'POST', body: { email: 'u@test.dev', name: 'U', password: 'password123' } })).body.token;
});

after(() => server.close());

async function call(path, { method = 'GET', body, token } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const admin = (path, opts = {}) => call(path, { ...opts, token: adminToken });

/* ---------- Провайдер NBP ---------- */

const nbpResponse = {
  table: 'C',
  effectiveDate: '2026-12-29',
  rates: [
    { code: 'USD', bid: 4.1159, ask: 4.1991 },
    { code: 'EUR', bid: 4.3916, ask: 4.4804 },
    { code: 'XDR', bid: 5.5, ask: 5.6 },
  ],
};

test('NBP: разбор живой таблицы C, XDR отбрасывается, повторный запрос из кэша', async () => {
  let calls = 0;
  const fetchImpl = async (url) => {
    calls++;
    assert.equal(url, NBP_URL);
    return new Response(JSON.stringify([nbpResponse]));
  };
  const nbp = createNbpProvider({ source: 'live', fetchImpl });
  const t = await nbp.table();
  assert.equal(t.source, 'live');
  assert.equal(t.date, '2026-12-29');
  assert.deepEqual(t.rates.USD, { bid: 4.1159, ask: 4.1991 });
  assert.equal(t.rates.XDR, undefined);
  await nbp.table();
  assert.equal(calls, 1);
});

test('NBP недоступен — учебная таблица с source: sample', async () => {
  const nbp = createNbpProvider({ source: 'live', fetchImpl: async () => { throw new Error('offline'); } });
  const t = await nbp.table();
  assert.equal(t.source, 'sample');
  assert.deepEqual(t.rates.EUR, SAMPLE_NBP.EUR);
});

/* ---------- Публичная страница ---------- */

test('гость получает курсы NBP; банков пока нет', async () => {
  const r = await call('/banks?currency=usd');
  assert.equal(r.status, 200);
  assert.equal(r.body.currency, 'USD');
  assert.equal(r.body.nbp.source, 'sample');
  assert.deepEqual({ bid: r.body.nbp.bid, ask: r.body.nbp.ask }, SAMPLE_NBP.USD);
  assert.ok(r.body.currencies.includes('EUR'));
  assert.deepEqual(r.body.banks, []);
  assert.deepEqual(r.body.best, { buy: null, sell: null });
});

test('неизвестная валюта — 400', async () => {
  const r = await call('/banks?currency=RUB');
  assert.equal(r.status, 400);
  assert.match(r.body.error, /Валюта должна быть одной из/);
});

/* ---------- Управление банками ---------- */

test('управление банками — только для администратора', async () => {
  assert.equal((await call('/admin/banks', { method: 'POST', body: { name: 'X' } })).status, 401);
  assert.equal((await call('/admin/banks', { method: 'POST', token: userToken, body: { name: 'X' } })).status, 403);
  assert.equal((await call('/admin/banks', { token: userToken })).status, 403);
});

test('котировки банков: лучший курс, валюта без котировки, source manual', async () => {
  const pko = (await admin('/admin/banks', { method: 'POST', body: { name: 'PKO BP' } })).body;
  const ing = (await admin('/admin/banks', { method: 'POST', body: { name: 'ING' } })).body;
  assert.equal((await admin(`/admin/banks/${pko.id}/quotes/EUR`, { method: 'PUT', body: { bid: 4.3, ask: 4.5 } })).status, 200);
  await admin(`/admin/banks/${ing.id}/quotes/eur`, { method: 'PUT', body: { bid: '4.35', ask: '4.55' } });
  await admin(`/admin/banks/${pko.id}/quotes/USD`, { method: 'PUT', body: { bid: 4.0, ask: 4.2 } });

  const eur = (await call('/banks?currency=EUR')).body;
  assert.deepEqual(eur.banks.map((b) => b.name), ['ING', 'PKO BP']);
  assert.ok(eur.banks.every((b) => b.source === 'manual' && b.updatedAt));
  assert.equal(eur.best.buy, pko.id, 'купить дешевле в PKO (ask 4.5)');
  assert.equal(eur.best.sell, ing.id, 'продать дороже в ING (bid 4.35)');

  const usd = (await call('/banks?currency=USD')).body;
  assert.deepEqual(usd.banks.map((b) => b.name), ['PKO BP'], 'ING без котировки USD не показывается');

  // удаление котировки и банка
  assert.equal((await admin(`/admin/banks/${pko.id}/quotes/USD`, { method: 'DELETE' })).status, 200);
  assert.deepEqual((await call('/banks?currency=USD')).body.banks, []);
  assert.equal((await admin(`/admin/banks/${ing.id}`, { method: 'DELETE' })).status, 204);
  assert.deepEqual((await call('/banks?currency=EUR')).body.banks.map((b) => b.name), ['PKO BP']);
  assert.equal((await admin(`/admin/banks/${ing.id}/quotes/EUR`, { method: 'PUT', body: { bid: 1, ask: 2 } })).status, 404);
  await admin(`/admin/banks/${pko.id}`, { method: 'DELETE' });
});

test('проверка котировок и названий', async () => {
  const bank = (await admin('/admin/banks', { method: 'POST', body: { name: 'Pekao' } })).body;
  const put = (body, code = 'EUR') => admin(`/admin/banks/${bank.id}/quotes/${code}`, { method: 'PUT', body });

  const inverted = await put({ bid: 4.6, ask: 4.5 });
  assert.equal(inverted.status, 400);
  assert.match(inverted.body.error, /покупки не может быть выше/);
  assert.equal((await put({ bid: -1, ask: 4.5 })).status, 400);
  assert.equal((await put({ bid: 'abc', ask: 4.5 })).status, 400);
  assert.equal((await put({ bid: 4.1234567, ask: 4.5 })).status, 400);
  assert.equal((await put({ bid: 0.012014, ask: 0.012256 }, 'HUF')).status, 200, '6 знаков для HUF допустимы');
  assert.equal((await put({ bid: 1, ask: 2 }, 'RUB')).status, 400);

  const dup = await admin('/admin/banks', { method: 'POST', body: { name: '  pekao ' } });
  assert.equal(dup.status, 400);
  assert.equal(dup.body.error, 'Банк с таким названием уже есть');
  assert.equal((await admin('/admin/banks', { method: 'POST', body: { name: '' } })).status, 400);

  const renamed = await admin(`/admin/banks/${bank.id}`, { method: 'PATCH', body: { name: 'Bank Pekao' } });
  assert.equal(renamed.body.name, 'Bank Pekao');
  assert.equal((await admin(`/admin/banks/${bank.id}`, { method: 'PATCH', body: { name: 'bank pekao' } })).status, 200, 'своё же имя можно');
});
