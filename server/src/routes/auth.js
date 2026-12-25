// Rotas de autenticação de conta — contrato §3.
import {
  addSecondsIso,
  hashPassword,
  nowIso,
  randomId,
  randomToken,
  sha256Hex,
  signJwt,
  verifyPassword,
  verifyJwt,
} from '../crypto.js';
import { errors } from '../errors.js';
import { isEmail, isNonEmptyString, normalizeEmail } from '../http.js';

function publicUser(row) {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    role: row.role,
    createdAt: row.created_at,
    mustChangePassword: Boolean(row.must_change_password),
  };
}

function issueAccessToken(config, user) {
  const { token } = signJwt(
    { sub: user.id, role: user.role, scope: 'api' },
    config.jwtSecret,
    config.accessTokenTtlSec,
    'access',
  );
  return { accessToken: token, expiresIn: config.accessTokenTtlSec };
}

function issueRefreshToken(db, config, userId, familyId) {
  const raw = randomToken(32);
  const now = nowIso();
  const expiresAt = addSecondsIso(config.refreshTokenTtlDays * 24 * 60 * 60);
  db.prepare(
    `INSERT INTO refresh_tokens (user_id, token_hash, family_id, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(userId, sha256Hex(raw), familyId, expiresAt, now);
  return { refreshToken: raw, refreshExpiresAt: expiresAt };
}

export function issueTokenPair(db, config, user, familyId = randomId('fam')) {
  return {
    ...issueAccessToken(config, user),
    ...issueRefreshToken(db, config, user.id, familyId),
  };
}

/** Devolve o utilizador autenticado (Bearer de acesso) ou null. */
export function getAuthUser(ctx) {
  const header = ctx.req.headers.authorization || '';
  const m = /^Bearer\s+(.+)$/i.exec(header);
  if (!m) return null;
  const payload = verifyJwt(m[1].trim(), ctx.config.jwtSecret);
  if (!payload || payload.scope !== 'api' || payload.typ !== 'access') return null;
  return ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(payload.sub) || null;
}

export function requireUser(ctx) {
  const user = ctx.user || getAuthUser(ctx);
  if (!user) throw errors.unauthorized();
  return user;
}

export function requireAdmin(ctx) {
  const user = requireUser(ctx);
  if (user.role !== 'admin') throw errors.forbidden();
  return user;
}

// ---------- handlers ----------

export async function register(ctx) {
  const { body, db, config } = ctx;
  const fields = {};
  const email = normalizeEmail(body.email);
  if (!isEmail(email)) fields.email = 'Email inválido.';
  if (typeof body.password !== 'string' || body.password.length < 8 || body.password.length > 256) {
    fields.password = 'Palavra-passe deve ter entre 8 e 256 caracteres.';
  }
  if (
    body.displayName !== undefined &&
    body.displayName !== null &&
    !isNonEmptyString(body.displayName, 2, 80)
  ) {
    fields.displayName = 'Nome deve ter entre 2 e 80 caracteres.';
  }
  if (Object.keys(fields).length) throw errors.validationError('Dados inválidos.', fields);

  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (existing) throw errors.emailTaken();

  const id = randomId('usr');
  const createdAt = nowIso();
  const passwordHash = await hashPassword(body.password);
  db.prepare(
    `INSERT INTO users (id, email, password_hash, display_name, role, created_at)
     VALUES (?, ?, ?, ?, 'user', ?)`,
  ).run(id, email, passwordHash, body.displayName ?? null, createdAt);

  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  const tokens = issueTokenPair(db, config, user);
  return { status: 201, body: { user: publicUser(user), ...tokens } };
}

export async function login(ctx) {
  const { body, db, config } = ctx;
  const fields = {};
  const email = normalizeEmail(body.email);
  if (!isEmail(email)) fields.email = 'Email inválido.';
  if (typeof body.password !== 'string' || body.password.length < 1) fields.password = 'Obrigatório.';
  if (Object.keys(fields).length) throw errors.validationError('Dados inválidos.', fields);

  ctx.applyRate('loginEmail', email);

  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (!user) throw errors.invalidCredentials();
  const ok = await verifyPassword(user.password_hash, body.password);
  if (!ok) throw errors.invalidCredentials();

  const tokens = issueTokenPair(db, config, user);
  return { status: 200, body: { user: publicUser(user), ...tokens } };
}

export async function refresh(ctx) {
  const { body, db, config } = ctx;
  if (!isNonEmptyString(body.refreshToken, 16, 256)) {
    throw errors.unauthorized('Refresh token inválido.');
  }
  const hash = sha256Hex(body.refreshToken);
  const row = db.prepare('SELECT * FROM refresh_tokens WHERE token_hash = ?').get(hash);
  if (!row) throw errors.unauthorized('Refresh token inválido.');
  if (row.revoked_at) {
    // Reutilização de token revogado: revoga toda a família.
    db.prepare('UPDATE refresh_tokens SET revoked_at = ? WHERE family_id = ? AND revoked_at IS NULL').run(
      nowIso(),
      row.family_id,
    );
    throw errors.unauthorized('Refresh token inválido.');
  }
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    throw errors.unauthorized('Refresh token expirado.');
  }
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(row.user_id);
  if (!user) throw errors.unauthorized();

  db.prepare('UPDATE refresh_tokens SET revoked_at = ? WHERE id = ?').run(nowIso(), row.id);
  const tokens = issueTokenPair(db, config, user, row.family_id);
  return { status: 200, body: tokens };
}

export async function logout(ctx) {
  const user = requireUser(ctx);
  const { body, db } = ctx;
  if (body.refreshToken !== undefined && body.refreshToken !== null) {
    if (typeof body.refreshToken !== 'string') throw errors.invalidRequest();
    db.prepare(
      'UPDATE refresh_tokens SET revoked_at = ? WHERE token_hash = ? AND user_id = ? AND revoked_at IS NULL',
    ).run(nowIso(), sha256Hex(body.refreshToken), user.id);
  } else {
    db.prepare('UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(
      nowIso(),
      user.id,
    );
  }
  return { status: 204 };
}

/** Muda a palavra-passe da própria conta (a temporária da entrega deixa de servir). */
export async function changePassword(ctx) {
  const user = requireUser(ctx);
  const { body, db } = ctx;
  const fields = {};
  if (typeof body.currentPassword !== 'string' || body.currentPassword.length < 1) {
    fields.currentPassword = 'Obrigatório.';
  }
  if (typeof body.newPassword !== 'string' || body.newPassword.length < 8 || body.newPassword.length > 256) {
    fields.newPassword = 'Entre 8 e 256 caracteres.';
  } else if (body.newPassword === body.currentPassword) {
    fields.newPassword = 'A palavra-passe nova tem de ser diferente.';
  }
  if (Object.keys(fields).length) throw errors.validationError('Dados inválidos.', fields);

  const ok = await verifyPassword(user.password_hash, body.currentPassword);
  if (!ok) throw errors.invalidCredentials('A palavra-passe atual não está certa.');

  db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?').run(
    await hashPassword(body.newPassword),
    user.id,
  );
  return { status: 200, body: { ok: true } };
}

export async function me(ctx) {
  const user = requireUser(ctx);
  const { db } = ctx;
  const snap = db
    .prepare('SELECT version, updated_at, size FROM sync_snapshots WHERE user_id = ?')
    .get(user.id);
  const lic = db
    .prepare(
      `SELECT plan, status, expires_at, created_at, package_gb FROM licenses
       WHERE lower(customer_email) = ? ORDER BY created_at DESC LIMIT 1`,
    )
    .get(user.email);

  return {
    status: 200,
    body: {
      user: publicUser(user),
      sync: snap ? { version: snap.version, updatedAt: snap.updated_at, size: snap.size } : null,
      // Consumo e limite do pacote: só metadados, nunca conteúdo (§15).
      quota: {
        bytes: Number.isInteger(user.quota_bytes) ? user.quota_bytes : null,
        used: snap ? snap.size : 0,
      },
      license: lic
        ? {
            plan: lic.plan,
            status: lic.status === 'active' ? 'active' : lic.status,
            expiresAt: lic.expires_at,
            activatedAt: lic.created_at,
            packageGb: lic.package_gb ?? null,
          }
        : null,
    },
  };
}
