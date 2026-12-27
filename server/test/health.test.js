import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers.js';

test('GET /health responde 200 com metadados e cabeçalhos', async () => {
  const srv = await startTestServer();
  try {
    const r = await srv.request('GET', '/health', { headers: { 'X-Request-Id': 'req-teste-1' } });
    assert.equal(r.status, 200);
    assert.equal(r.body.status, 'ok');
    assert.equal(r.body.service, 'livro-vivo-server');
    assert.equal(r.body.apiVersion, 'v1');
    assert.equal(r.headers.get('x-api-version'), 'v1');
    assert.equal(r.headers.get('x-request-id'), 'req-teste-1');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('x-frame-options'), 'DENY');
    assert.ok(r.body.time);
  } finally {
    await srv.stop();
  }
});

test('rotas inexistentes dão 404 JSON e métodos errados 405 JSON', async () => {
  const srv = await startTestServer();
  try {
    const nf = await srv.request('GET', '/nao-existe');
    assert.equal(nf.status, 404);
    assert.equal(nf.body.error.code, 'not_found');

    const ma = await srv.request('DELETE', '/health');
    assert.equal(ma.status, 405);
    assert.equal(ma.body.error.code, 'method_not_allowed');
  } finally {
    await srv.stop();
  }
});

test('Content-Type errado dá 415 e JSON malformado dá 400', async () => {
  const srv = await startTestServer();
  try {
    const ct = await srv.request('POST', '/auth/register', {
      body: '{"email":"a@b.co"}',
      headers: { 'Content-Type': 'text/plain' },
    });
    assert.equal(ct.status, 415);
    assert.equal(ct.body.error.code, 'unsupported_media_type');

    const bad = await srv.request('POST', '/auth/register', { body: '{not json' });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error.code, 'invalid_request');
  } finally {
    await srv.stop();
  }
});

test('CORS só reflete origens permitidas', async () => {
  const srv = await startTestServer();
  try {
    const allowed = await srv.request('GET', '/health', {
      headers: { Origin: 'https://tauri.localhost' },
    });
    assert.equal(allowed.headers.get('access-control-allow-origin'), 'https://tauri.localhost');

    const denied = await srv.request('GET', '/health', {
      headers: { Origin: 'https://site-qualquer.example' },
    });
    assert.equal(denied.headers.get('access-control-allow-origin'), null);
  } finally {
    await srv.stop();
  }
});

test('Pacotes: os preços do ambiente são semeados quando a base é nova', async () => {
  const { openDb } = await import('../src/db.js');
  const { seedDefaultPackages, applySchema } = await import('../src/schema.js');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lv-pkg-'));
  const db = openDb(path.join(dir, 'db.sqlite'));
  applySchema(db, { defaultPackages: false });
  seedDefaultPackages(db, {
    packageCurrency: 'AOA',
    packagePrices: { pkg_essencial: 30000000, pkg_familia: 75000000, pkg_arquivo: 120000000 },
  });
  const rows = db.prepare('SELECT id, preco_centavos, moeda FROM packages ORDER BY ordem').all();
  assert.deepEqual(
    rows.map((r) => [r.id, r.preco_centavos, r.moeda]),
    [
      ['pkg_essencial', 30000000, 'AOA'],
      ['pkg_familia', 75000000, 'AOA'],
      ['pkg_arquivo', 120000000, 'AOA'],
    ],
  );
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Pacotes: uma base já criada recebe os preços do ambiente sem os sobrepor', async () => {
  const { openDb } = await import('../src/db.js');
  const { seedDefaultPackages, applySchema } = await import('../src/schema.js');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lv-pkg2-'));
  const db = openDb(path.join(dir, 'db.sqlite'));
  applySchema(db, { defaultPackages: false });
  seedDefaultPackages(db, {});
  // Preço já definido pelo admin num pacote: não pode ser substituído.
  db.prepare(
    "UPDATE packages SET preco_centavos = 999, preco_anual_centavos = 999 WHERE id = 'pkg_familia'",
  ).run();
  seedDefaultPackages(db, {
    packageCurrency: 'AOA',
    packagePrices: { pkg_essencial: 30000000, pkg_familia: 75000000, pkg_arquivo: 120000000 },
  });
  const rows = db.prepare('SELECT id, preco_centavos FROM packages ORDER BY ordem').all();
  assert.deepEqual(
    rows.map((r) => [r.id, r.preco_centavos]),
    [
      ['pkg_essencial', 30000000],
      ['pkg_familia', 999],
      ['pkg_arquivo', 120000000],
    ],
  );
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
