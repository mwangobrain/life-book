// Licenças — contrato §5 (código Ed25519, verificação online + chave pública para verificação offline).
import { nowIso, randomId, sha256Hex } from '../crypto.js';
import { errors } from '../errors.js';
import { parseAndVerifyLicenseCode } from '../license.js';
import { isNonEmptyString } from '../http.js';

export async function getPublicKey(ctx) {
  return { status: 200, body: ctx.keys.publicInfo };
}

export async function verifyLicense(ctx) {
  const { body, db, keys, config } = ctx;
  const fields = {};
  if (!isNonEmptyString(body.licenseCode, 1, 1024)) fields.licenseCode = 'Código obrigatório.';
  if (!isNonEmptyString(body.deviceId, 1, 64)) fields.deviceId = 'String de 1 a 64 caracteres.';
  if (
    body.deviceName !== undefined &&
    body.deviceName !== null &&
    !isNonEmptyString(body.deviceName, 1, 120)
  ) {
    fields.deviceName = 'String de 1 a 120 caracteres.';
  }
  if (Object.keys(fields).length) throw errors.validationError('Dados inválidos.', fields);

  // Limite por código de licença (além do limite por IP aplicado na rota).
  ctx.applyRate('licenseVerifyCode', sha256Hex(body.licenseCode).slice(0, 16));

  const parsed = parseAndVerifyLicenseCode(body.licenseCode, keys.publicKey);
  if (!parsed) throw errors.licenseInvalid();

  const { payload } = parsed;
  const license = db.prepare('SELECT * FROM licenses WHERE id = ?').get(payload.id);
  if (!license) throw errors.licenseInvalid();

  // Licenças emitidas pelo site ficam ligadas a uma conta: o código não vale por outro id.
  if (license.user_id && payload.sub !== license.user_id) throw errors.licenseInvalid();

  if (license.status === 'revoked') throw errors.licenseRevoked();

  const now = Date.now();
  const payloadExpMs = payload.exp === null ? null : payload.exp * 1000;
  const dbExpMs = license.expires_at ? new Date(license.expires_at).getTime() : null;
  if (
    (payloadExpMs !== null && payloadExpMs <= now) ||
    (dbExpMs !== null && dbExpMs <= now)
  ) {
    throw errors.licenseExpired();
  }

  const nowIsoStr = nowIso();
  const result = db.transaction(() => {
    const existing = db
      .prepare('SELECT * FROM license_activations WHERE license_id = ? AND device_id = ?')
      .get(license.id, body.deviceId);

    if (existing) {
      db.prepare('UPDATE license_activations SET last_seen_at = ?, device_name = COALESCE(?, device_name) WHERE id = ?').run(
        nowIsoStr,
        body.deviceName ?? null,
        existing.id,
      );
    } else {
      const count = db
        .prepare('SELECT COUNT(*) AS c FROM license_activations WHERE license_id = ?')
        .get(license.id).c;
      if (count >= license.max_devices) {
        throw errors.deviceLimitReached(count, license.max_devices);
      }
      db.prepare(
        `INSERT INTO license_activations (id, license_id, device_id, device_name, activated_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(randomId('act'), license.id, body.deviceId, body.deviceName ?? null, nowIsoStr, nowIsoStr);
    }

    const seatsUsed = db
      .prepare('SELECT COUNT(*) AS c FROM license_activations WHERE license_id = ?')
      .get(license.id).c;
    return seatsUsed;
  });

  const seatsUsed = result();

  return {
    status: 200,
    body: {
      valid: true,
      license: {
        id: license.id,
        plan: license.plan,
        status: 'active',
        expiresAt: license.expires_at,
        activatedAt: license.created_at,
        deviceId: body.deviceId,
        maxDevices: license.max_devices,
        seatsUsed,
        packageGb: license.package_gb ?? null,
      },
      serverTime: nowIsoStr,
    },
  };
}
