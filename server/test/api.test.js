import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { createDb } from '../src/db.js';
import { createRatesProvider } from '../src/rates.js';

let server;
let base;

before(async () => {
  const app = createApp({
    db: createDb(':memory:'),
    rates: createRatesProvider({ source: 'sample' }),
    jwtSecret: 'test-secret',
  });
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${server.address().port}/api`;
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

async function register(email = `u${Math.random()}@test.dev`) {
  const r = await call('/auth/register', { method: 'POST', body: { email, name: 'Тест', password: 'password123' } });
  assert.equal(r.status, 201);
  return r.body.token;
}

test('health отдаёт версию и коммит сборки', async () => {
  const r = await call('/health');
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.match(r.body.version, /^\d+\.\d+\.\d+/);
  assert.equal(typeof r.body.commit, 'string');
});

test('список валют доступен без входа и помечен источником', async () => {
  const r = await call('/currencies');
  assert.equal(r.status, 200);
  assert.ok(r.body.currencies.includes('USD'));
  assert.equal(r.body.source, 'sample');
});

test('регистрация, вход и профиль', async () => {
  const email = 'anna@test.dev';
  await register(email);

  const dup = await call('/auth/register', { method: 'POST', body: { email, name: 'X', password: 'password123' } });
  assert.equal(dup.status, 409);

  const bad = await call('/auth/login', { method: 'POST', body: { email, password: 'wrong-pass' } });
  assert.equal(bad.status, 401);

  const ok = await call('/auth/login', { method: 'POST', body: { email, password: 'password123' } });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.user.email, email);
  assert.equal(ok.body.user.passwordHash, undefined, 'хеш пароля не должен уходить клиенту');

  const me = await call('/me', { token: ok.body.token });
  assert.equal(me.body.user.name, 'Тест');
});

test('без токена кабинет закрыт', async () => {
  for (const path of ['/history', '/favorites', '/me']) {
    const r = await call(path);
    assert.equal(r.status, 401, path);
  }
  const fav = await call('/favorites', { method: 'POST', body: { from: 'USD', to: 'EUR' } });
  assert.equal(fav.status, 401);
});

test('гость конвертирует без входа, и конвертация никуда не пишется', async () => {
  const token = await register();
  const guest = await call('/convert', { method: 'POST', body: { amount: 100, from: 'USD', to: 'EUR' } });
  assert.equal(guest.status, 200);
  assert.equal(guest.body.result, 90.9091);
  assert.equal(guest.body.source, 'sample');

  const own = await call('/convert', { method: 'POST', token, body: { amount: 5, from: 'USD', to: 'GBP' } });
  assert.equal(own.status, 200);
  const h = await call('/history', { token });
  assert.deepEqual(h.body.items.map((i) => i.to), ['GBP'], 'в истории только своя конвертация');
});

test('неверный токен на открытом маршруте — 401, а не гостевой режим', async () => {
  const r = await call('/convert', { method: 'POST', token: 'garbage', body: { amount: 1, from: 'USD', to: 'EUR' } });
  assert.equal(r.status, 401);
});

test('конвертация считает кросс-курс и пишется в историю', async () => {
  const token = await register();
  const r = await call('/convert', { method: 'POST', token, body: { amount: 100, from: 'usd', to: 'EUR' } });
  assert.equal(r.status, 200);
  assert.equal(r.body.from, 'USD');
  // Учебные курсы: 1 EUR = 1.1 USD, значит 100 USD = 90.9091 EUR
  assert.equal(r.body.result, 90.9091);
  assert.equal(r.body.source, 'sample');

  const h = await call('/history', { token });
  assert.equal(h.body.items.length, 1);
  assert.equal(h.body.items[0].to, 'EUR');
});

test('некорректные данные отклоняются понятной ошибкой', async () => {
  const token = await register();
  const neg = await call('/convert', { method: 'POST', token, body: { amount: -5, from: 'USD', to: 'EUR' } });
  assert.equal(neg.status, 400);
  const unknown = await call('/convert', { method: 'POST', token, body: { amount: 5, from: 'USD', to: 'XYZ' } });
  assert.equal(unknown.status, 400);
  assert.match(unknown.body.error, /XYZ/);
});

test('избранное изолировано между пользователями', async () => {
  const alice = await register();
  const bob = await register();
  const fav = await call('/favorites', { method: 'POST', token: alice, body: { from: 'USD', to: 'RUB' } });
  assert.equal(fav.status, 201);

  const bobList = await call('/favorites', { token: bob });
  assert.equal(bobList.body.items.length, 0);

  const steal = await call(`/favorites/${fav.body.id}`, { method: 'DELETE', token: bob });
  assert.equal(steal.status, 404, 'чужую запись удалить нельзя');

  const mine = await call(`/favorites/${fav.body.id}`, { method: 'DELETE', token: alice });
  assert.equal(mine.status, 204);
});

test('RUB доступна: конвертация USD→RUB и основная валюта RUB', async () => {
  const token = await register();
  const r = await call('/convert', { method: 'POST', token, body: { amount: 100, from: 'USD', to: 'RUB' } });
  assert.equal(r.status, 200);
  assert.equal(r.body.source, 'sample');
  assert.equal(r.body.provider, 'sample');

  const h = await call('/history', { token });
  assert.equal(h.body.items[0].source, 'sample');
  assert.equal(h.body.items[0].provider, 'sample');

  const me = await call('/me', { method: 'PATCH', token, body: { baseCurrency: 'RUB' } });
  assert.equal(me.status, 200);
  assert.equal(me.body.user.baseCurrency, 'RUB');

  const c = await call('/currencies');
  assert.ok(c.body.sampleCurrencies.includes('RUB'));
  assert.equal(c.body.providers['currency-api'].source, 'sample');
});
