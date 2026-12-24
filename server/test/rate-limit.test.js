import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers.js';

test('rate limit: registo devolve 429 com Retry-After após 5 tentativas', async () => {
  const srv = await startTestServer({ rateLimitDisabled: false });
  try {
    let last;
    for (let i = 0; i < 6; i += 1) {
      last = await srv.request('POST', '/auth/register', {
        body: { email: `user${i}@exemplo.ao`, password: 'segredo-forte-123' },
      });
      if (i < 5) assert.equal(last.status, 201);
    }
    assert.equal(last.status, 429);
    assert.equal(last.body.error.code, 'rate_limited');
    assert.ok(Number(last.headers.get('retry-after')) > 0);
  } finally {
    await srv.stop();
  }
});

test('rate limit: login por email bloqueia ao 6.º erro (limite 5/15min)', async () => {
  const srv = await startTestServer({ rateLimitDisabled: false });
  try {
    // registar primeiro (1 pedido de register) e depois testar só login
    const reg = await srv.request('POST', '/auth/register', {
      body: { email: 'alvo@exemplo.ao', password: 'segredo-forte-123' },
    });
    assert.equal(reg.status, 201);
    let last;
    for (let i = 0; i < 6; i += 1) {
      last = await srv.request('POST', '/auth/login', {
        body: { email: 'alvo@exemplo.ao', password: 'errada-12345' },
      });
    }
    assert.equal(last.status, 429);
    assert.equal(last.body.error.code, 'rate_limited');
  } finally {
    await srv.stop();
  }
});
