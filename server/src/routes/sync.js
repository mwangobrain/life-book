// Sync de snapshot cifrado ponta-a-ponta — contrato §4.
// O servidor guarda apenas o blob opaco versionado; nunca vê conteúdo em claro.
import { b64DecodeStrict, nowIso } from '../crypto.js';
import { errors } from '../errors.js';
import { isNonEmptyString } from '../http.js';
import { requireUser } from './auth.js';

function metaOf(row) {
  return row ? { version: row.version, updatedAt: row.updated_at, size: row.size } : null;
}

export async function getMeta(ctx) {
  const user = requireUser(ctx);
  const row = ctx.db
    .prepare('SELECT version, updated_at, size FROM sync_snapshots WHERE user_id = ?')
    .get(user.id);
  return { status: 200, body: { meta: metaOf(row) } };
}

export async function getSnapshot(ctx) {
  const user = requireUser(ctx);
  const row = ctx.db.prepare('SELECT * FROM sync_snapshots WHERE user_id = ?').get(user.id);
  if (!row) return { status: 200, body: { snapshot: null } };
  return {
    status: 200,
    body: {
      snapshot: {
        version: row.version,
        updatedAt: row.updated_at,
        alg: row.alg,
        kdf: {
          algorithm: row.kdf_algorithm,
          iterations: row.kdf_iterations,
          salt: row.kdf_salt,
        },
        iv: row.iv,
        ciphertext: row.ciphertext,
        deviceId: row.device_id,
      },
    },
  };
}

export async function putSnapshot(ctx) {
  const user = requireUser(ctx);
  const { body, db, config } = ctx;
  const fields = {};

  let baseVersion = body.baseVersion;
  if (baseVersion === null || baseVersion === undefined) baseVersion = 0;
  if (!Number.isInteger(baseVersion) || baseVersion < 0) {
    fields.baseVersion = 'Inteiro >= 0 ou null.';
  }
  if (body.alg !== 'AES-256-GCM') fields.alg = 'Deve ser AES-256-GCM.';

  const kdf = body.kdf;
  if (!kdf || typeof kdf !== 'object' || Array.isArray(kdf)) {
    fields.kdf = 'Objeto kdf obrigatório.';
  } else {
    if (kdf.algorithm !== 'PBKDF2-HMAC-SHA256') fields['kdf.algorithm'] = 'Deve ser PBKDF2-HMAC-SHA256.';
    if (!Number.isInteger(kdf.iterations) || kdf.iterations < 100000) {
      fields['kdf.iterations'] = 'Inteiro >= 100000.';
    }
    const salt = b64DecodeStrict(kdf.salt);
    if (!salt || salt.length < 16) fields['kdf.salt'] = 'Base64 de >= 16 bytes.';
  }

  const iv = b64DecodeStrict(body.iv);
  if (!iv || iv.length !== 12) fields.iv = 'Base64 de exatamente 12 bytes.';

  const ciphertext = b64DecodeStrict(body.ciphertext);
  if (!ciphertext || ciphertext.length < 17) {
    fields.ciphertext = 'Base64 de >= 17 bytes.';
  } else if (ciphertext.length > config.maxCiphertextBytes) {
    fields.ciphertext = `Máximo ${config.maxCiphertextBytes} bytes.`;
  }

  if (
    body.deviceId !== undefined &&
    body.deviceId !== null &&
    !isNonEmptyString(body.deviceId, 1, 64)
  ) {
    fields.deviceId = 'String de 1 a 64 caracteres.';
  }

  if (Object.keys(fields).length) throw errors.validationError('Dados inválidos.', fields);

  const size = ciphertext.length;

  // Quota do pacote (§15): o pacote comprado limita o snapshot cifrado.
  const quota = Number.isInteger(user.quota_bytes) ? user.quota_bytes : null;
  if (quota !== null && size > quota) throw errors.quotaExceeded(quota, size);

  const updatedAt = nowIso();

  const tx = db.transaction(() => {
    const current = db
      .prepare('SELECT version, updated_at FROM sync_snapshots WHERE user_id = ?')
      .get(user.id);
    const currentVersion = current ? current.version : 0;
    if (baseVersion !== currentVersion) {
      throw errors.versionConflict(currentVersion, current ? current.updated_at : null);
    }
    const nextVersion = currentVersion + 1;
    db.prepare(
      `INSERT INTO sync_snapshots
         (user_id, version, updated_at, alg, kdf_algorithm, kdf_iterations, kdf_salt, iv, ciphertext, device_id, size)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         version = excluded.version,
         updated_at = excluded.updated_at,
         alg = excluded.alg,
         kdf_algorithm = excluded.kdf_algorithm,
         kdf_iterations = excluded.kdf_iterations,
         kdf_salt = excluded.kdf_salt,
         iv = excluded.iv,
         ciphertext = excluded.ciphertext,
         device_id = excluded.device_id,
         size = excluded.size`,
    ).run(
      user.id,
      nextVersion,
      updatedAt,
      body.alg,
      kdf.algorithm,
      kdf.iterations,
      kdf.salt,
      body.iv,
      body.ciphertext,
      body.deviceId ?? null,
      size,
    );
    return nextVersion;
  });

  const version = tx();
  return { status: 200, body: { version, updatedAt, size } };
}

export async function deleteSnapshot(ctx) {
  const user = requireUser(ctx);
  ctx.db.prepare('DELETE FROM sync_snapshots WHERE user_id = ?').run(user.id);
  return { status: 204 };
}
