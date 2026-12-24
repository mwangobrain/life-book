import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, registerUser, loginUser } from './helpers.js';

test('registo, login, me e logout', async () => {
  const srv = await startTestServer();
  try {
    const reg = await srv.request('POST', '/auth/register', {
      body: { email: '  Ana@Exemplo.AO ', password: 'segredo-forte-123', displayName: 'Ana' },
    });
    assert.equal(reg.status, 201);
    assert.equal(reg.body.user.email, 'ana@exemplo.ao');
    assert.equal(reg.body.user.role, 'user');
    assert.ok(reg.body.accessToken);
    assert.equal(reg.body.expiresIn, 900);
    assert.match(reg.body.refreshToken, /^[0-9a-f]{64}$/);

    const dup = await srv.request('POST', '/auth/register', {
      body: { email: 'ana@exemplo.ao', password: 'outra-passe-123' },
    });
    assert.equal(dup.status, 409);
    assert.equal(dup.body.error.code, 'email_taken');

    const loginBad = await srv.request('POST', '/auth/login', {
      body: { email: 'ana@exemplo.ao', password: 'errada-123' },
    });
    assert.equal(loginBad.status, 401);
    assert.equal(loginBad.body.error.code, 'invalid_credentials');

    const login = await loginUser(srv, 'ANA@exemplo.ao', 'segredo-forte-123');
    assert.ok(login.accessToken);

    const me = await srv.request('GET', '/auth/me', { token: login.accessToken });
    assert.equal(me.status, 200);
    assert.equal(me.body.user.email, 'ana@exemplo.ao');
    assert.equal(me.body.sync, null);
    assert.equal(me.body.license, null);

    const noAuth = await srv.request('GET', '/auth/me');
    assert.equal(noAuth.status, 401);
    assert.equal(noAuth.body.error.code, 'unauthorized');

    const out = await srv.request('POST', '/auth/logout', {
      token: login.accessToken,
      body: { refreshToken: login.refreshToken },
    });
    assert.equal(out.status, 204);

    const reuse = await srv.request('POST', '/auth/refresh', {
      body: { refreshToken: login.refreshToken },
    });
    assert.equal(reuse.status, 401);
  } finally {
    await srv.stop();
  }
});

test('refresh roda o token e reutilização de revogado revoga a família', async () => {
  const srv = await startTestServer();
  try {
    const reg = await registerUser(srv);
    const r1 = await srv.request('POST', '/auth/refresh', { body: { refreshToken: reg.refreshToken } });
    assert.equal(r1.status, 200);
    assert.notEqual(r1.body.refreshToken, reg.refreshToken);

    // token antigo já revogado → 401 e revoga a família (incluindo o novo)
    const reuse = await srv.request('POST', '/auth/refresh', { body: { refreshToken: reg.refreshToken } });
    assert.equal(reuse.status, 401);

    const afterFamilyRevoke = await srv.request('POST', '/auth/refresh', {
      body: { refreshToken: r1.body.refreshToken },
    });
    assert.equal(afterFamilyRevoke.status, 401);
  } finally {
    await srv.stop();
  }
});

test('validação de registo devolve 422 com campos', async () => {
  const srv = await startTestServer();
  try {
    const r = await srv.request('POST', '/auth/register', {
      body: { email: 'nao-email', password: '123' },
    });
    assert.equal(r.status, 422);
    assert.equal(r.body.error.code, 'validation_error');
    assert.ok(r.body.error.details.fields.email);
    assert.ok(r.body.error.details.fields.password);
  } finally {
    await srv.stop();
  }
});

test('palavras-passe guardadas com argon2id (nunca em claro)', async () => {
  const srv = await startTestServer();
  try {
    await registerUser(srv, 'hash@exemplo.ao', 'minha-passe-unica-987');
    const row = srv.db.prepare('SELECT password_hash FROM users WHERE email = ?').get('hash@exemplo.ao');
    assert.match(row.password_hash, /^\$argon2id\$/);
    assert.ok(!row.password_hash.includes('minha-passe-unica-987'));
  } finally {
    await srv.stop();
  }
});
