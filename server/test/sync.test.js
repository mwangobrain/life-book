import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, registerUser } from './helpers.js';

function makeBlob(seed = 1, size = 64) {
  const salt = Buffer.alloc(16, seed).toString('base64');
  const iv = Buffer.alloc(12, seed + 1).toString('base64');
  const ct = Buffer.alloc(size, seed + 2).toString('base64');
  return {
    alg: 'AES-256-GCM',
    kdf: { algorithm: 'PBKDF2-HMAC-SHA256', iterations: 310000, salt },
    iv,
    ciphertext: ct,
    deviceId: 'dev_teste',
  };
}

test('sync: meta vazio, PUT versionado, 409 em versão obsoleta, GET e DELETE', async () => {
  const srv = await startTestServer();
  try {
    const { accessToken: token } = await registerUser(srv);

    const meta0 = await srv.request('GET', '/sync/meta', { token });
    assert.equal(meta0.status, 200);
    assert.equal(meta0.body.meta, null);

    const snap0 = await srv.request('GET', '/sync/snapshot', { token });
    assert.equal(snap0.status, 200);
    assert.equal(snap0.body.snapshot, null);

    const blob1 = makeBlob(1, 80);
    const put1 = await srv.request('PUT', '/sync/snapshot', {
      token,
      body: { baseVersion: 0, ...blob1 },
    });
    assert.equal(put1.status, 200);
    assert.equal(put1.body.version, 1);
    assert.equal(put1.body.size, 80);

    // versão obsoleta → 409 com currentVersion
    const conflict = await srv.request('PUT', '/sync/snapshot', {
      token,
      body: { baseVersion: 0, ...makeBlob(2, 90) },
    });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.error.code, 'version_conflict');
    assert.equal(conflict.body.error.details.currentVersion, 1);

    // repetir com baseVersion atual → versão 2
    const put2 = await srv.request('PUT', '/sync/snapshot', {
      token,
      body: { baseVersion: 1, ...makeBlob(2, 90) },
    });
    assert.equal(put2.status, 200);
    assert.equal(put2.body.version, 2);

    const meta = await srv.request('GET', '/sync/meta', { token });
    assert.equal(meta.body.meta.version, 2);
    assert.equal(meta.body.meta.size, 90);

    const snap = await srv.request('GET', '/sync/snapshot', { token });
    assert.equal(snap.status, 200);
    assert.equal(snap.body.snapshot.version, 2);
    assert.equal(snap.body.snapshot.alg, 'AES-256-GCM');
    assert.equal(snap.body.snapshot.kdf.iterations, 310000);
    assert.equal(snap.body.snapshot.ciphertext, makeBlob(2, 90).ciphertext);
    assert.equal(snap.body.snapshot.deviceId, 'dev_teste');

    const del = await srv.request('DELETE', '/sync/snapshot', { token });
    assert.equal(del.status, 204);
    const after = await srv.request('GET', '/sync/meta', { token });
    assert.equal(after.body.meta, null);
  } finally {
    await srv.stop();
  }
});

test('sync: validação rejeita alg/kdf/iv/ciphertext inválidos', async () => {
  const srv = await startTestServer();
  try {
    const { accessToken: token } = await registerUser(srv);
    const bad = await srv.request('PUT', '/sync/snapshot', {
      token,
      body: {
        baseVersion: 0,
        alg: 'AES-128-CBC',
        kdf: { algorithm: 'SHA-256', iterations: 1, salt: 'abc' },
        iv: 'AAAA',
        ciphertext: 'AAAA',
      },
    });
    assert.equal(bad.status, 422);
    assert.equal(bad.body.error.code, 'validation_error');
    const fields = bad.body.error.details.fields;
    assert.ok(fields.alg);
    assert.ok(fields['kdf.algorithm']);
    assert.ok(fields['kdf.iterations']);
    assert.ok(fields['kdf.salt']);
    assert.ok(fields.iv);
    assert.ok(fields.ciphertext);
  } finally {
    await srv.stop();
  }
});

test('sync: BD guarda apenas blob opaco (ciphertext) e metadados', async () => {
  const srv = await startTestServer();
  try {
    const { accessToken: token } = await registerUser(srv);
    const plaintext = 'SEGREDO-EM-CLARO-NAO-DEVE-APARECER-12345';
    const ct = Buffer.from(plaintext, 'utf8').toString('base64');
    const put = await srv.request('PUT', '/sync/snapshot', {
      token,
      body: {
        baseVersion: 0,
        alg: 'AES-256-GCM',
        kdf: { algorithm: 'PBKDF2-HMAC-SHA256', iterations: 310000, salt: Buffer.alloc(16, 9).toString('base64') },
        iv: Buffer.alloc(12, 7).toString('base64'),
        ciphertext: Buffer.from('conteudo-cifrado-opaco-abcdef', 'utf8').toString('base64'),
        deviceId: 'dev_x',
      },
    });
    assert.equal(put.status, 200);

    const row = srv.db.prepare('SELECT * FROM sync_snapshots').get();
    const dump = JSON.stringify(row);
    assert.ok(!dump.includes(plaintext));
    assert.equal(row.ciphertext, Buffer.from('conteudo-cifrado-opaco-abcdef', 'utf8').toString('base64'));
    assert.equal(row.alg, 'AES-256-GCM');
    void ct;
  } finally {
    await srv.stop();
  }
});

test('sync: isolamento entre utilizadores', async () => {
  const srv = await startTestServer();
  try {
    const a = await registerUser(srv, 'a@exemplo.ao');
    const b = await registerUser(srv, 'b@exemplo.ao');
    await srv.request('PUT', '/sync/snapshot', { token: a.accessToken, body: { baseVersion: 0, ...makeBlob(3) } });
    const bMeta = await srv.request('GET', '/sync/meta', { token: b.accessToken });
    assert.equal(bMeta.body.meta, null);
  } finally {
    await srv.stop();
  }
});
