import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { startTestServer, loginUser, registerUser } from './helpers.js';

async function startWithAdmin(overrides = {}) {
  return startTestServer({
    adminEmail: 'admin@exemplo.ao',
    adminPassword: 'admin-segredo-123',
    ...overrides,
  });
}

function verifyCodeOffline(code, jwk) {
  const parts = code.split('.');
  assert.equal(parts.length, 3);
  assert.equal(parts[0], 'LV2');
  const signed = `LV2.${parts[1]}`;
  const sig = Buffer.from(parts[2], 'base64url');
  const publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  return {
    valid: crypto.verify(null, Buffer.from(signed, 'utf8'), publicKey, sig),
    payload: JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')),
  };
}

test('licença: emitida assinada Ed25519, verificável offline com chave pública', async () => {
  const srv = await startWithAdmin();
  try {
    const admin = await loginUser(srv, 'admin@exemplo.ao', 'admin-segredo-123');

    const pub = await srv.request('GET', '/license/public-key');
    assert.equal(pub.status, 200);
    assert.equal(pub.body.algorithm, 'Ed25519');
    assert.equal(pub.body.jwk.crv, 'Ed25519');
    assert.equal(Buffer.from(pub.body.publicKey, 'base64').length, 32);

    const created = await srv.request('POST', '/admin/licenses', {
      token: admin.accessToken,
      body: { plan: 'lifetime', maxDevices: 2, customerName: 'Ana', customerEmail: 'ana@exemplo.ao' },
    });
    assert.equal(created.status, 201);
    const lic = created.body.licenses[0];
    assert.match(lic.code, /^LV2\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    assert.equal(lic.keyPrefix, `LV2.${lic.code.split('.')[1].slice(0, 8)}`);

    const offline = verifyCodeOffline(lic.code, pub.body.jwk);
    assert.equal(offline.valid, true);
    assert.equal(offline.payload.v, 1);
    assert.equal(offline.payload.id, lic.id);
    assert.equal(offline.payload.plan, 'lifetime');
    assert.equal(offline.payload.maxDevices, 2);
    assert.equal(offline.payload.exp, null);

    // código adulterado é rejeitado na verificação online
    const tampered = lic.code.slice(0, -2) + (lic.code.endsWith('AA') ? 'BB' : 'AA');
    const bad = await srv.request('POST', '/license/verify', {
      body: { licenseCode: tampered, deviceId: 'dev_1' },
    });
    assert.equal(bad.status, 404);
    assert.equal(bad.body.error.code, 'license_invalid');
  } finally {
    await srv.stop();
  }
});

test('licença: ativação por dispositivo, limite de dispositivos, revogação e expiração', async () => {
  const srv = await startWithAdmin();
  try {
    const admin = await loginUser(srv, 'admin@exemplo.ao', 'admin-segredo-123');
    const created = await srv.request('POST', '/admin/licenses', {
      token: admin.accessToken,
      body: { plan: 'lifetime', maxDevices: 2 },
    });
    const lic = created.body.licenses[0];

    const v1 = await srv.request('POST', '/license/verify', {
      body: { licenseCode: lic.code, deviceId: 'dev_1', deviceName: 'PC da Ana' },
    });
    assert.equal(v1.status, 200);
    assert.equal(v1.body.valid, true);
    assert.equal(v1.body.license.seatsUsed, 1);

    // idempotente para o mesmo dispositivo
    const v1again = await srv.request('POST', '/license/verify', {
      body: { licenseCode: lic.code, deviceId: 'dev_1' },
    });
    assert.equal(v1again.status, 200);
    assert.equal(v1again.body.license.seatsUsed, 1);

    const v2 = await srv.request('POST', '/license/verify', {
      body: { licenseCode: lic.code, deviceId: 'dev_2' },
    });
    assert.equal(v2.status, 200);
    assert.equal(v2.body.license.seatsUsed, 2);

    const v3 = await srv.request('POST', '/license/verify', {
      body: { licenseCode: lic.code, deviceId: 'dev_3' },
    });
    assert.equal(v3.status, 409);
    assert.equal(v3.body.error.code, 'device_limit_reached');
    assert.equal(v3.body.error.details.maxDevices, 2);

    // libertar dispositivo permite outra ativação
    const free = await srv.request('DELETE', `/admin/licenses/${lic.id}/activations/dev_1`, {
      token: admin.accessToken,
    });
    assert.equal(free.status, 204);
    const v3b = await srv.request('POST', '/license/verify', {
      body: { licenseCode: lic.code, deviceId: 'dev_3' },
    });
    assert.equal(v3b.status, 200);

    // revogação → 403 na verificação seguinte
    const revoke = await srv.request('DELETE', `/admin/licenses/${lic.id}`, { token: admin.accessToken });
    assert.equal(revoke.status, 204);
    const revoked = await srv.request('POST', '/license/verify', {
      body: { licenseCode: lic.code, deviceId: 'dev_2' },
    });
    assert.equal(revoked.status, 403);
    assert.equal(revoked.body.error.code, 'license_revoked');

    // licença expirada (emitida com exp no passado não é possível pela API → inserir via PATCH)
    const created2 = await srv.request('POST', '/admin/licenses', {
      token: admin.accessToken,
      body: { plan: 'annual', expiresAt: new Date(Date.now() + 86400000).toISOString(), maxDevices: 1 },
    });
    const lic2 = created2.body.licenses[0];
    const past = new Date(Date.now() - 3600000).toISOString();
    const patched = await srv.request('PATCH', `/admin/licenses/${lic2.id}`, {
      token: admin.accessToken,
      body: { expiresAt: past },
    });
    assert.equal(patched.status, 200);
    const expired = await srv.request('POST', '/license/verify', {
      body: { licenseCode: lic2.code, deviceId: 'dev_1' },
    });
    assert.equal(expired.status, 410);
    assert.equal(expired.body.error.code, 'license_expired');
  } finally {
    await srv.stop();
  }
});

test('licença: só admin gere licenças; reemissão assina de novo o mesmo id', async () => {
  const srv = await startWithAdmin();
  try {
    const user = await registerUser(srv, 'user@exemplo.ao');
    const forbidden = await srv.request('POST', '/admin/licenses', {
      token: user.accessToken,
      body: { plan: 'lifetime' },
    });
    assert.equal(forbidden.status, 403);
    assert.equal(forbidden.body.error.code, 'forbidden');

    const admin = await loginUser(srv, 'admin@exemplo.ao', 'admin-segredo-123');
    const created = await srv.request('POST', '/admin/licenses', {
      token: admin.accessToken,
      body: { plan: 'trial', expiresAt: new Date(Date.now() + 86400000).toISOString(), maxDevices: 1, count: 2 },
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.licenses.length, 2);

    const list = await srv.request('GET', '/admin/licenses?limit=10', { token: admin.accessToken });
    assert.equal(list.status, 200);
    assert.equal(list.body.total, 2);
    assert.ok(list.body.licenses.every((l) => l.code === undefined));

    const id = created.body.licenses[0].id;
    const re = await srv.request('POST', `/admin/licenses/${id}/reissue-code`, { token: admin.accessToken });
    assert.equal(re.status, 200);
    const pub = await srv.request('GET', '/license/public-key');
    const offline = verifyCodeOffline(re.body.license.code, pub.body.jwk);
    assert.equal(offline.valid, true);
    assert.equal(offline.payload.id, id);
    assert.ok(typeof offline.payload.exp === 'number');

    const stats = await srv.request('GET', '/admin/stats', { token: admin.accessToken });
    assert.equal(stats.status, 200);
    assert.equal(stats.body.licenses.total, 2);
    assert.equal(stats.body.users, 2);
  } finally {
    await srv.stop();
  }
});
