// A pergunta da semana (§23): ligar, desligar e ver quando é a próxima.
import { errors } from '../errors.js';
import { nowIso } from '../crypto.js';
import { requireUser } from './auth.js';
import { proximaSegunda } from '../digest/index.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const publico = (row, user, now = new Date()) => ({
  enabled: Boolean(row && row.enabled),
  email: row ? row.email : user.email,
  lastSentAt: row ? row.last_sent_at : '',
  nextAt: row ? row.next_at : proximaSegunda(now).toISOString(),
  enviados: row ? row.enviados : 0,
});

/** GET /api/v1/digest */
export async function getDigest(ctx) {
  const user = requireUser(ctx);
  const row = ctx.db.prepare('SELECT * FROM digests WHERE user_id = ?').get(user.id);
  return { status: 200, body: { digest: publico(row, user) } };
}

/**
 * PUT /api/v1/digest — corpo `{ enabled, email? }`.
 * Ligar agenda a próxima segunda-feira às 9h UTC; desligar só desliga.
 */
export async function putDigest(ctx) {
  const user = requireUser(ctx);
  const corpo = ctx.body || {};
  if (typeof corpo.enabled !== 'boolean') {
    throw errors.validationError('Diz se queres receber ou não.', {
      enabled: 'Tem de ser verdadeiro ou falso.',
    });
  }
  const existente = ctx.db.prepare('SELECT * FROM digests WHERE user_id = ?').get(user.id);
  // Sem email no pedido fica o que já estava escolhido (ou o da conta).
  const email = String(corpo.email == null ? (existente && existente.email) || user.email : corpo.email)
    .trim()
    .toLowerCase();
  if (corpo.email !== undefined && corpo.email !== null && !EMAIL.test(email)) {
    throw errors.validationError('O email não parece válido.', {
      email: 'Escreve um email como nome@exemplo.com.',
    });
  }
  const agora = new Date();
  const nextAt = existente && existente.enabled ? existente.next_at : proximaSegunda(agora).toISOString();
  ctx.db
    .prepare(
      `INSERT INTO digests (user_id, email, enabled, enviados, last_sent_at, next_at, created_at, updated_at)
       VALUES (@user_id, @email, @enabled, 0, '', @next_at, @agora, @agora)
       ON CONFLICT (user_id) DO UPDATE SET
         email = excluded.email,
         enabled = excluded.enabled,
         next_at = CASE WHEN digests.enabled = 0 AND excluded.enabled = 1
                        THEN excluded.next_at ELSE digests.next_at END,
         updated_at = excluded.updated_at`,
    )
    .run({
      user_id: user.id,
      email: email || user.email,
      enabled: corpo.enabled ? 1 : 0,
      next_at: nextAt,
      agora: nowIso(),
    });
  const row = ctx.db.prepare('SELECT * FROM digests WHERE user_id = ?').get(user.id);
  return { status: 200, body: { digest: publico(row, user, agora) } };
}
