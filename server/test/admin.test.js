// Админ-панель (specs/007-admin-panel.md).

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { createApp } from '../src/app.js';
import { createDb } from '../src/db.js';
import { createRatesProvider } from '../src/rates.js';

let server;
let base;
let db;
let adminToken;

const ADMIN = { email: 'Boss@Test.dev', password: 'admin-pass-1' };

before(async () => {
  db = createDb(':memory:');
  db.ensureAdmin({ email: ADMIN.email, passwordHash: await bcrypt.hash(ADMIN.password, 4) });
  const app = createApp({ db, rates: createRatesProvider({ source: 'sample' }), jwtSecret: 'test-secret' });
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${server.address().port}/api`;
  adminToken = (await call('/auth/login', { method: 'POST', body: ADMIN })).body.token;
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

async function register(extra = {}) {
  const email = `u${Math.random()}@test.dev`;
  const r = await call('/auth/register', { method: 'POST', body: { email, name: 'Тест', password: 'password123', ...extra } });
  assert.equal(r.status, 201);
  return r.body;
}

const ADMIN_ROUTES = [
  ['GET', '/admin/stats'],
  ['GET', '/admin/users'],
  ['DELETE', '/admin/users/some-id'],
];

test('гостю админка закрыта (401), обычному пользователю — 403', async () => {
  const { token } = await register();
  for (const [method, path] of ADMIN_ROUTES) {
    assert.equal((await call(path, { method })).status, 401, `${method} ${path} гость`);
    const r = await call(path, { method, token });
    assert.equal(r.status, 403, `${method} ${path} пользователь`);
    assert.equal(r.body.error, 'Нужны права администратора');
  }
});

test('админ входит паролем из env, email без учёта регистра, роль видна в /me', async () => {
  assert.ok(adminToken);
  const me = await call('/me', { token: adminToken });
  assert.equal(me.body.user.role, 'admin');
  assert.equal(me.body.user.email, 'boss@test.dev');
});

test('регистрация не позволяет назначить себе роль admin', async () => {
  const { token, user } = await register({ role: 'admin' });
  assert.equal(user.role, 'user');
  assert.equal((await call('/admin/users', { token })).status, 403);
});

test('ensureAdmin повышает существующего пользователя, старый пароль перестаёт подходить', async () => {
  const { user } = await register();
  db.ensureAdmin({ email: user.email, passwordHash: await bcrypt.hash('new-admin-pass', 4) });
  const old = await call('/auth/login', { method: 'POST', body: { email: user.email, password: 'password123' } });
  assert.equal(old.status, 401);
  const fresh = await call('/auth/login', { method: 'POST', body: { email: user.email, password: 'new-admin-pass' } });
  assert.equal(fresh.status, 200);
  assert.equal(fresh.body.user.role, 'admin');
});

test('список пользователей без хешей паролей, со счётчиками', async () => {
  const { token, user } = await register();
  await call('/convert', { method: 'POST', token, body: { amount: 1, from: 'USD', to: 'EUR' } });
  await call('/favorites', { method: 'POST', token, body: { from: 'USD', to: 'EUR' } });
  const r = await call('/admin/users', { token: adminToken });
  assert.equal(r.status, 200);
  assert.ok(!JSON.stringify(r.body).includes('passwordHash'));
  assert.ok(!JSON.stringify(r.body).includes('$2'), 'хеш bcrypt не утекает');
  const row = r.body.items.find((u) => u.id === user.id);
  assert.deepEqual({ conversions: row.conversions, favorites: row.favorites, role: row.role }, { conversions: 1, favorites: 1, role: 'user' });
});

test('удаление пользователя каскадное и не трогает чужие данные; токен удалённого — 401', async () => {
  const victim = await register();
  const other = await register();
  for (const t of [victim.token, other.token]) {
    await call('/convert', { method: 'POST', token: t, body: { amount: 1, from: 'USD', to: 'EUR' } });
    await call('/favorites', { method: 'POST', token: t, body: { from: 'USD', to: 'GBP' } });
  }
  const del = await call(`/admin/users/${victim.user.id}`, { method: 'DELETE', token: adminToken });
  assert.equal(del.status, 204);

  const users = (await call('/admin/users', { token: adminToken })).body.items;
  assert.ok(!users.some((u) => u.id === victim.user.id));
  assert.equal(db.listConversions(victim.user.id).length, 0);
  assert.equal(db.listFavorites(victim.user.id).length, 0);
  assert.equal(db.listConversions(other.user.id).length, 1);
  assert.equal(db.listFavorites(other.user.id).length, 1);

  assert.equal((await call('/me', { token: victim.token })).status, 401);
  assert.equal((await call(`/admin/users/${victim.user.id}`, { method: 'DELETE', token: adminToken })).status, 404);
});

test('нельзя удалить себя или другого администратора', async () => {
  const me = (await call('/me', { token: adminToken })).body.user;
  const self = await call(`/admin/users/${me.id}`, { method: 'DELETE', token: adminToken });
  assert.equal(self.status, 400);
  assert.equal(self.body.error, 'Нельзя удалить самого себя');

  const { user } = await register();
  db.ensureAdmin({ email: user.email, passwordHash: 'x' });
  const other = await call(`/admin/users/${user.id}`, { method: 'DELETE', token: adminToken });
  assert.equal(other.status, 400);
  assert.equal(other.body.error, 'Нельзя удалить администратора');
});

test('статистика: конвертации за сегодня и неделю, топ пар', () => {
  const s = createDb(':memory:');
  const u = s.createUser({ email: 'a@b.c', name: 'A', passwordHash: 'x' });
  s.createUser({ email: 'adm@b.c', name: 'B', passwordHash: 'x', role: 'admin' });
  const now = new Date('2026-06-15T12:00:00');
  const add = (from, to, daysAgo) => {
    const row = s.addConversion(u.id, { from, to, amount: 1, result: 1, rate: 1 });
    row.createdAt = new Date(now.getTime() - daysAgo * 86400000).toISOString();
  };
  add('USD', 'EUR', 0);
  add('USD', 'EUR', 0);
  add('USD', 'PLN', 3);
  add('EUR', 'GBP', 30);
  const st = s.stats(now);
  assert.equal(st.users, 2);
  assert.equal(st.admins, 1);
  assert.equal(st.conversionsTotal, 4);
  assert.equal(st.conversionsToday, 2);
  assert.equal(st.conversions7d, 3);
  assert.deepEqual(st.topPairs[0], { from: 'USD', to: 'EUR', count: 2 });
  assert.equal(st.topPairs.length, 3);
});

test('GET /admin/stats отвечает админу', async () => {
  const r = await call('/admin/stats', { token: adminToken });
  assert.equal(r.status, 200);
  assert.equal(typeof r.body.users, 'number');
  assert.ok(Array.isArray(r.body.topPairs));
});
