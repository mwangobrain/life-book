// Administração de licenças — contrato §6 (exige role admin).
import { nowIso, randomId } from '../crypto.js';
import { errors } from '../errors.js';
import { isEmail, isIntInRange, isIsoDate, isNonEmptyString, normalizeEmail } from '../http.js';
import { issueLicenseCode } from '../license.js';

const PLANS = ['lifetime', 'annual', 'trial'];

function seatsUsed(db, licenseId) {
  return db.prepare('SELECT COUNT(*) AS c FROM license_activations WHERE license_id = ?').get(licenseId).c;
}

function publicLicense(db, row, withCode = null) {
  return {
    id: row.id,
    ...(withCode !== null ? { code: withCode } : {}),
    keyPrefix: row.key_prefix,
    plan: row.plan,
    status: row.status === 'active' && row.expires_at && new Date(row.expires_at).getTime() <= Date.now()
      ? 'expired'
      : row.status,
    maxDevices: row.max_devices,
    seatsUsed: seatsUsed(db, row.id),
    expiresAt: row.expires_at,
    customerName: row.customer_name,
    customerEmail: row.customer_email,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function createLicenses(ctx) {
  const { body, db } = ctx;
  const fields = {};

  if (!PLANS.includes(body.plan)) fields.plan = 'lifetime | annual | trial.';
  const maxDevices = body.maxDevices === undefined || body.maxDevices === null ? 2 : body.maxDevices;
  if (!isIntInRange(maxDevices, 1, 10)) fields.maxDevices = 'Inteiro 1–10.';
  const count = body.count === undefined || body.count === null ? 1 : body.count;
  if (!isIntInRange(count, 1, 100)) fields.count = 'Inteiro 1–100.';

  let expiresAt = null;
  if (body.plan === 'lifetime') {
    if (body.expiresAt !== undefined && body.expiresAt !== null) {
      fields.expiresAt = 'Deve ser null para lifetime.';
    }
  } else if (PLANS.includes(body.plan)) {
    if (!isIsoDate(body.expiresAt)) fields.expiresAt = 'ISO-8601 obrigatório para plano não-lifetime.';
    else if (new Date(body.expiresAt).getTime() <= Date.now()) fields.expiresAt = 'Deve ser no futuro.';
    else expiresAt = new Date(body.expiresAt).toISOString();
  }

  if (body.customerName !== undefined && body.customerName !== null && !isNonEmptyString(body.customerName, 1, 120)) {
    fields.customerName = '1–120 caracteres.';
  }
  if (
    body.customerEmail !== undefined &&
    body.customerEmail !== null &&
    !isEmail(normalizeEmail(body.customerEmail))
  ) {
    fields.customerEmail = 'Email inválido.';
  }
  if (Object.keys(fields).length) throw errors.validationError('Dados inválidos.', fields);

  const createdAt = nowIso();
  const created = [];
  const insert = db.prepare(
    `INSERT INTO licenses (id, key_prefix, plan, status, max_devices, expires_at, customer_name, customer_email, created_at, updated_at)
     VALUES (?, ?, ?, 'active', ?, ?, ?, ?, ?, ?)`,
  );

  for (let i = 0; i < count; i += 1) {
    const id = randomId('lic');
    const row = {
      id,
      plan: body.plan,
      max_devices: maxDevices,
      expires_at: expiresAt,
      customer_name: body.customerName ?? null,
      customer_email: body.customerEmail ? normalizeEmail(body.customerEmail) : null,
      created_at: createdAt,
      updated_at: createdAt,
    };
    const issued = issueLicenseCode(ctx.keys, row);
    row.key_prefix = issued.keyPrefix;
    insert.run(
      row.id,
      row.key_prefix,
      row.plan,
      row.max_devices,
      row.expires_at,
      row.customer_name,
      row.customer_email,
      row.created_at,
      row.updated_at,
    );
    const stored = db.prepare('SELECT * FROM licenses WHERE id = ?').get(id);
    created.push(publicLicense(db, stored, issued.code));
  }

  return { status: 201, body: { licenses: created } };
}

export async function listLicenses(ctx) {
  const { db, query } = ctx;
  const fields = {};
  const status = query.get('status') || null;
  if (status && !['active', 'revoked', 'expired'].includes(status)) {
    fields.status = 'active | revoked | expired.';
  }
  const limitRaw = Number.parseInt(query.get('limit') || '50', 10);
  const offsetRaw = Number.parseInt(query.get('offset') || '0', 10);
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 200) : 50;
  const offset = Number.isFinite(offsetRaw) && offsetRaw >= 0 ? offsetRaw : 0;
  if (Object.keys(fields).length) throw errors.validationError('Query inválida.', fields);

  const now = nowIso();
  const where = [];
  const params = [];
  if (status === 'active') {
    where.push("status = 'active' AND (expires_at IS NULL OR expires_at > ?)");
    params.push(now);
  } else if (status === 'revoked') {
    where.push("status = 'revoked'");
  } else if (status === 'expired') {
    where.push("status = 'active' AND expires_at IS NOT NULL AND expires_at <= ?");
    params.push(now);
  }
  const q = (query.get('q') || '').trim();
  if (q) {
    where.push('(key_prefix LIKE ? OR customer_email LIKE ? OR customer_name LIKE ?)');
    const like = `%${q}%`;
    params.push(like, like, like);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = db.prepare(`SELECT COUNT(*) AS c FROM licenses ${whereSql}`).get(...params).c;
  const rows = db
    .prepare(`SELECT * FROM licenses ${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
    .all(...params, limit, offset);

  return {
    status: 200,
    body: { licenses: rows.map((r) => publicLicense(db, r)), total, limit, offset },
  };
}

export async function getLicense(ctx) {
  const { db, params } = ctx;
  const row = db.prepare('SELECT * FROM licenses WHERE id = ?').get(params.id);
  if (!row) throw errors.notFound('Licença não encontrada.');
  const activations = db
    .prepare(
      `SELECT id, device_id, device_name, activated_at, last_seen_at
       FROM license_activations WHERE license_id = ? ORDER BY activated_at DESC`,
    )
    .all(row.id)
    .map((a) => ({
      id: a.id,
      deviceId: a.device_id,
      deviceName: a.device_name,
      activatedAt: a.activated_at,
      lastSeenAt: a.last_seen_at,
    }));
  return { status: 200, body: { license: publicLicense(db, row), activations } };
}

export async function patchLicense(ctx) {
  const { body, db, params } = ctx;
  const row = db.prepare('SELECT * FROM licenses WHERE id = ?').get(params.id);
  if (!row) throw errors.notFound('Licença não encontrada.');

  const fields = {};
  const sets = [];
  const values = [];

  if (body.status !== undefined) {
    if (!['active', 'revoked'].includes(body.status)) fields.status = 'active | revoked.';
    else {
      sets.push('status = ?');
      values.push(body.status);
    }
  }
  if (body.maxDevices !== undefined) {
    if (!isIntInRange(body.maxDevices, 1, 10)) fields.maxDevices = 'Inteiro 1–10.';
    else {
      sets.push('max_devices = ?');
      values.push(body.maxDevices);
    }
  }
  if (body.plan !== undefined) {
    if (!PLANS.includes(body.plan)) fields.plan = 'lifetime | annual | trial.';
    else {
      sets.push('plan = ?');
      values.push(body.plan);
    }
  }
  if (body.expiresAt !== undefined) {
    if (body.expiresAt !== null && !isIsoDate(body.expiresAt)) fields.expiresAt = 'ISO-8601 ou null.';
    else {
      sets.push('expires_at = ?');
      values.push(body.expiresAt === null ? null : new Date(body.expiresAt).toISOString());
    }
  }
  if (body.customerName !== undefined) {
    if (body.customerName !== null && !isNonEmptyString(body.customerName, 1, 120)) fields.customerName = '1–120 caracteres.';
    else {
      sets.push('customer_name = ?');
      values.push(body.customerName);
    }
  }
  if (body.customerEmail !== undefined) {
    if (body.customerEmail !== null && !isEmail(body.customerEmail)) fields.customerEmail = 'Email inválido.';
    else {
      sets.push('customer_email = ?');
      values.push(body.customerEmail === null ? null : normalizeEmail(body.customerEmail));
    }
  }
  if (Object.keys(fields).length) throw errors.validationError('Dados inválidos.', fields);
  if (!sets.length) return { status: 200, body: { license: publicLicense(db, row) } };

  // Consistência plano/expiração após a alteração.
  const nextPlan = body.plan !== undefined ? body.plan : row.plan;
  const nextExpires = body.expiresAt !== undefined
    ? (body.expiresAt === null ? null : new Date(body.expiresAt).toISOString())
    : row.expires_at;
  if (nextPlan === 'lifetime' && nextExpires !== null) {
    throw errors.validationError('Plano lifetime não pode ter expiresAt.', { expiresAt: 'Deve ser null.' });
  }
  if (nextPlan !== 'lifetime' && nextExpires === null) {
    throw errors.validationError('Plano não-lifetime exige expiresAt.', { expiresAt: 'Obrigatório.' });
  }

  sets.push('updated_at = ?');
  values.push(nowIso());
  values.push(row.id);
  db.prepare(`UPDATE licenses SET ${sets.join(', ')} WHERE id = ?`).run(...values);
  const updated = db.prepare('SELECT * FROM licenses WHERE id = ?').get(row.id);
  return { status: 200, body: { license: publicLicense(db, updated) } };
}

export async function deleteActivation(ctx) {
  const { db, params } = ctx;
  const row = db.prepare('SELECT id FROM licenses WHERE id = ?').get(params.id);
  if (!row) throw errors.notFound('Licença não encontrada.');
  db.prepare('DELETE FROM license_activations WHERE license_id = ? AND device_id = ?').run(
    params.id,
    params.deviceId,
  );
  return { status: 204 };
}

export async function reissueCode(ctx) {
  const { db, params, keys } = ctx;
  const row = db.prepare('SELECT * FROM licenses WHERE id = ?').get(params.id);
  if (!row) throw errors.notFound('Licença não encontrada.');
  const issued = issueLicenseCode(keys, row);
  return { status: 200, body: { license: publicLicense(db, row, issued.code) } };
}

export async function revokeLicense(ctx) {
  const { db, params } = ctx;
  const row = db.prepare('SELECT id FROM licenses WHERE id = ?').get(params.id);
  if (!row) throw errors.notFound('Licença não encontrada.');
  db.prepare("UPDATE licenses SET status = 'revoked', updated_at = ? WHERE id = ?").run(nowIso(), row.id);
  return { status: 204 };
}

export async function stats(ctx) {
  const { db } = ctx;
  const now = nowIso();
  const users = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
  const total = db.prepare('SELECT COUNT(*) AS c FROM licenses').get().c;
  const revoked = db.prepare("SELECT COUNT(*) AS c FROM licenses WHERE status = 'revoked'").get().c;
  const active = db
    .prepare("SELECT COUNT(*) AS c FROM licenses WHERE status = 'active' AND (expires_at IS NULL OR expires_at > ?)")
    .get(now).c;
  const activations = db.prepare('SELECT COUNT(*) AS c FROM license_activations').get().c;
  const snapshots = db.prepare('SELECT COUNT(*) AS c FROM sync_snapshots').get().c;
  const sharesActive = db
    .prepare(
      "SELECT COUNT(*) AS c FROM book_shares WHERE revoked_at IS NULL AND expires_at > ? AND (max_unlocks IS NULL OR unlock_count < max_unlocks)",
    )
    .get(now).c;
  const sharesTotal = db.prepare('SELECT COUNT(*) AS c FROM book_shares').get().c;
  const storageBytes = db.prepare('SELECT COALESCE(SUM(size), 0) AS s FROM sync_snapshots').get().s;

  return {
    status: 200,
    body: {
      users,
      licenses: { total, active, revoked },
      activations,
      snapshots,
      shares: { active: sharesActive, expired: sharesTotal - sharesActive },
      storageBytes,
    },
  };
}
