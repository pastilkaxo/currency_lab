// CORS для клиента на GitHub Pages (spec 004).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { createDb } from '../src/db.js';
import { createRatesProvider } from '../src/rates.js';

const ALLOWED = 'https://pastilkaxo.github.io';
const servers = [];

async function start(corsOrigin) {
  const app = createApp({
    db: createDb(':memory:'),
    rates: createRatesProvider({ source: 'sample' }),
    jwtSecret: 'test-secret',
    corsOrigin,
  });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  servers.push(server);
  return `http://127.0.0.1:${server.address().port}/api`;
}

let base;
before(async () => {
  base = await start(ALLOWED);
});
after(() => servers.forEach((s) => s.close()));

test('разрешённый origin получает заголовки CORS', async () => {
  const res = await fetch(`${base}/health`, { headers: { origin: ALLOWED } });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('access-control-allow-origin'), ALLOWED);
});

test('чужой origin не получает заголовков CORS', async () => {
  const res = await fetch(`${base}/health`, { headers: { origin: 'https://evil.example' } });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('access-control-allow-origin'), null);
});

test('preflight OPTIONS отвечает 204 и разрешает authorization', async () => {
  const res = await fetch(`${base}/me`, {
    method: 'OPTIONS',
    headers: { origin: ALLOWED, 'access-control-request-method': 'PATCH', 'access-control-request-headers': 'authorization' },
  });
  assert.equal(res.status, 204);
  assert.match(res.headers.get('access-control-allow-headers'), /authorization/);
  assert.match(res.headers.get('access-control-allow-methods'), /PATCH/);
  // PUT нужен для котировок банков в админке (spec 008).
  assert.match(res.headers.get('access-control-allow-methods'), /PUT/);
});

test('без corsOrigin заголовки CORS не ставятся', async () => {
  const plain = await start(undefined);
  const res = await fetch(`${plain}/health`, { headers: { origin: ALLOWED } });
  assert.equal(res.headers.get('access-control-allow-origin'), null);
});
