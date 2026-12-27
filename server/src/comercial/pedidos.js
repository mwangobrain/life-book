// Camada comercial (§15): pedidos de licença, comprovativos, pacotes, contas e auditoria.
// Regra que atravessa tudo: o servidor só guarda metadados; o conteúdo do cliente é cifrado
// no dispositivo e nunca é lido aqui.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { hashPassword, nowIso, randomId, randomToken, sha256Hex } from '../crypto.js';
import { CICLOS, planoDaBase, precoDoCiclo } from './planos.js';
import { issueLicenseCode } from '../license.js';
import { credentialsEmail, resetEmail } from '../mail.js';
import { getSetting, nextReference, referencePrefixOf, SETTING_KEYS, setSetting } from '../settings.js';

export const REQUEST_STATES = Object.freeze([
  'pedido',
  'comprovativo_recebido',
  'pago',
  'aprovado',
  'entregue',
  'recusado',
]);

export const PROOF_TYPES = Object.freeze({
  'application/pdf': 'pdf',
  'image/png': 'png',
  'image/jpeg': 'jpeg',
  'image/webp': 'webp',
});

const GIB = 1024 * 1024 * 1024;

// ---------- utilidades ----------

/** Palavra-passe temporária legível e forte (sem caracteres ambíguos). */
export function temporaryPassword(groups = 3) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const parts = [];
  for (let g = 0; g < groups; g += 1) {
    let part = '';
    for (let i = 0; i < 4; i += 1) part += alphabet[crypto.randomInt(alphabet.length)];
    parts.push(part);
  }
  return parts.join('-');
}

/** Registo de auditoria: ação, alvo e detalhe sem dados pessoais. */
export function audit(db, { adminUserId = null, acao, alvoTipo = '', alvoId = '', detalhe = {} }) {
  db.prepare(
    `INSERT INTO admin_audit (id, admin_user_id, acao, alvo_tipo, alvo_id, detalhe_json, criado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(randomId('aud'), adminUserId, acao, alvoTipo, alvoId, JSON.stringify(detalhe), nowIso());
}

export function publicPackage(row) {
  const plano = planoDaBase(row);
  return {
    id: row.id,
    nome: row.nome,
    descricao: plano.descricao,
    gb: row.gb,
    moeda: row.moeda,
    // `precoCentavos` continua a ser o anual, para quem já lia este campo.
    precoCentavos: plano.precoAnualCentavos,
    precoAnualCentavos: plano.precoAnualCentavos,
    precoMensalCentavos: plano.precoMensalCentavos,
    preco: plano.precoAnualCentavos > 0 ? plano.precoAnualCentavos / 100 : null,
    precoMensal: plano.precoMensalCentavos > 0 ? plano.precoMensalCentavos / 100 : null,
    inclui: plano.inclui,
    limites: plano.limites,
    ativo: Boolean(row.ativo),
    ordem: row.ordem,
    quotaBytes: row.gb * GIB,
  };
}

export function publicRequest(row, { withDelivery = false } = {}) {
  return {
    id: row.id,
    referencia: row.referencia,
    nome: row.nome,
    email: row.email,
    telefone: row.telefone,
    pais: row.pais,
    cidade: row.cidade,
    pacote: {
      id: row.package_id,
      nome: row.package_nome,
      gb: row.package_gb,
      ciclo: row.package_ciclo || 'anual',
      valorCentavos: row.valor_centavos ?? null,
    },
    livro: row.livro_nome,
    estado: row.estado,
    comprovativo: row.comprovativo_ficheiro
      ? { recebidoEm: row.comprovativo_em, bytes: row.comprovativo_bytes, mime: row.comprovativo_mime }
      : null,
    criadoEm: row.criado_em,
    atualizadoEm: row.atualizado_em,
    aprovadoEm: row.aprovado_em,
    notaRecusa: row.nota_recusa,
    userId: row.user_id,
    licenseId: row.license_id,
    ...(withDelivery
      ? {
          entrega: {
            estado: row.entrega_estado,
            em: row.entrega_em,
            mensagem: row.entrega_mensagem,
          },
        }
      : {}),
  };
}

/** Versão pública (o próprio pedido, com o token): sem ids internos nem notas do admin. */
export function publicRequestForClient(row) {
  return {
    referencia: row.referencia,
    estado: row.estado,
    pacote: {
      nome: row.package_nome,
      gb: row.package_gb,
      ciclo: row.package_ciclo || 'anual',
      valorCentavos: row.valor_centavos ?? null,
    },
    livro: row.livro_nome,
    criadoEm: row.criado_em,
    comprovativoRecebido: Boolean(row.comprovativo_ficheiro),
  };
}

export function findRequestByToken(db, id, token) {
  if (!id || !token) return null;
  const row = db.prepare('SELECT * FROM license_requests WHERE id = ?').get(id);
  if (!row) return null;
  const typed = Buffer.from(sha256Hex(String(token)), 'utf8');
  const stored = Buffer.from(row.token_hash, 'utf8');
  if (typed.length !== stored.length) return null;
  return crypto.timingSafeEqual(typed, stored) ? row : null;
}

// ---------- pacotes ----------

export function listPackages(db, { onlyActive = false } = {}) {
  const where = onlyActive ? 'WHERE ativo = 1' : '';
  return db
    .prepare(`SELECT * FROM packages ${where} ORDER BY ordem ASC, gb ASC`)
    .all()
    .map(publicPackage);
}

export function createPackage(
  db,
  { nome, descricao = '', gb, precoAnualCentavos, precoMensalCentavos, moeda, ativo, ordem },
) {
  const id = randomId('pkg');
  const now = nowIso();
  const anual = precoAnualCentavos ?? 0;
  // Sem preço mensal indicado, o mensal é o anual a dividir por doze, mais 10%.
  const mensal = precoMensalCentavos ?? Math.round((anual / 12) * 1.1);
  db.prepare(
    `INSERT INTO packages
       (id, nome, descricao, gb, preco_centavos, preco_anual_centavos, preco_mensal_centavos,
        moeda, ativo, ordem, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, nome, descricao, gb, anual, anual, mensal, moeda, ativo ? 1 : 0, ordem, now, now);
  return publicPackage(db.prepare('SELECT * FROM packages WHERE id = ?').get(id));
}

export function patchPackage(db, id, changes) {
  const row = db.prepare('SELECT * FROM packages WHERE id = ?').get(id);
  if (!row) return null;
  const sets = [];
  const values = [];
  const map = {
    nome: 'nome',
    descricao: 'descricao',
    gb: 'gb',
    precoAnualCentavos: 'preco_anual_centavos',
    precoMensalCentavos: 'preco_mensal_centavos',
    moeda: 'moeda',
    ativo: 'ativo',
    ordem: 'ordem',
  };
  Object.entries(map).forEach(([key, column]) => {
    if (changes[key] === undefined) return;
    sets.push(`${column} = ?`);
    values.push(key === 'ativo' ? (changes[key] ? 1 : 0) : changes[key]);
  });
  if (changes.limites !== undefined) {
    sets.push('limites_json = ?');
    values.push(JSON.stringify(changes.limites || {}));
  }
  if (changes.inclui !== undefined) {
    sets.push('inclui_json = ?');
    values.push(JSON.stringify(changes.inclui || {}));
  }
  // O preço anual manda no `preco_centavos` legado, para não haver duas verdades.
  if (changes.precoAnualCentavos !== undefined) {
    sets.push('preco_centavos = ?');
    values.push(changes.precoAnualCentavos);
  }
  if (!sets.length) return publicPackage(row);
  sets.push('atualizado_em = ?');
  values.push(nowIso(), id);
  db.prepare(`UPDATE packages SET ${sets.join(', ')} WHERE id = ?`).run(...values);
  return publicPackage(db.prepare('SELECT * FROM packages WHERE id = ?').get(id));
}

export function deletePackage(db, id) {
  const row = db.prepare('SELECT id FROM packages WHERE id = ?').get(id);
  if (!row) return false;
  db.prepare('DELETE FROM packages WHERE id = ?').run(id);
  return true;
}

// ---------- pedidos ----------

/**
 * Cria o pedido e devolve a referência de pagamento, os dados de pagamento e o token
 * (única vez que o token sai do servidor).
 */
export function createRequest(db, input) {
  const pkg = db.prepare('SELECT * FROM packages WHERE id = ? AND ativo = 1').get(input.packageId);
  if (!pkg) return null;
  const ciclo = CICLOS.includes(input.ciclo) ? input.ciclo : 'anual';
  const valor = precoDoCiclo(planoDaBase(pkg), ciclo);
  const token = randomToken(24);
  const id = randomId('req');
  const referencia = nextReference(db, { prefix: referencePrefixOf(db) });
  const now = nowIso();
  db.prepare(
    `INSERT INTO license_requests
       (id, referencia, token_hash, nome, email, telefone, pais, cidade,
        package_id, package_nome, package_gb, package_ciclo, valor_centavos,
        livro_nome, estado, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pedido', ?, ?)`,
  ).run(
    id,
    referencia,
    sha256Hex(token),
    input.nome,
    input.email,
    input.telefone,
    input.pais,
    input.cidade,
    pkg.id,
    pkg.nome,
    pkg.gb,
    ciclo,
    valor,
    input.livroNome,
    now,
    now,
  );
  return { id, token, referencia, ciclo, valorCentavos: valor };
}

export function listRequests(db, { estado = null, q = '', limit = 50, offset = 0 } = {}) {
  const where = [];
  const params = [];
  if (estado) {
    where.push('estado = ?');
    params.push(estado);
  }
  if (q) {
    where.push('(referencia LIKE ? OR nome LIKE ? OR email LIKE ? OR livro_nome LIKE ?)');
    const like = `%${q}%`;
    params.push(like, like, like, like);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = db.prepare(`SELECT COUNT(*) AS c FROM license_requests ${whereSql}`).get(...params).c;
  const rows = db
    .prepare(`SELECT * FROM license_requests ${whereSql} ORDER BY criado_em DESC LIMIT ? OFFSET ?`)
    .all(...params, limit, offset);
  return { total, requests: rows.map((r) => publicRequest(r, { withDelivery: true })) };
}

// ---------- comprovativos ----------

function proofDir(config) {
  fs.mkdirSync(config.comprovativosDir, { recursive: true, mode: 0o700 });
  return config.comprovativosDir;
}

function sniffType(bytes) {
  if (bytes.length >= 5 && bytes.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString('latin1') === 'RIFF' &&
    bytes.subarray(8, 12).toString('latin1') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

/**
 * Guarda o comprovativo com nome opaco. Devolve { ok } ou { error }.
 * O ficheiro nunca fica acessível por URL público: só o admin o abre.
 */
export function storeProof(db, config, { id, token, mimeType, data }) {
  const row = findRequestByToken(db, id, token);
  if (!row) return { error: 'not_found' };
  if (row.estado === 'recusado') return { error: 'recusado' };
  if (!PROOF_TYPES[mimeType]) return { error: 'unsupported_media_type' };
  const bytes = Buffer.from(String(data || ''), 'base64');
  if (!bytes.length) return { error: 'empty' };
  if (bytes.length > config.comprovativoMaxBytes) return { error: 'too_large' };
  const detected = sniffType(bytes);
  if (detected !== mimeType) return { error: 'unsupported_media_type' };

  const dir = proofDir(config);
  const ficheiro = `${row.id}-${randomToken(6)}.bin`;
  fs.writeFileSync(path.join(dir, ficheiro), bytes, { mode: 0o600 });
  const anterior = row.comprovativo_ficheiro;
  const now = nowIso();
  db.prepare(
    `UPDATE license_requests
       SET comprovativo_ficheiro = ?, comprovativo_mime = ?, comprovativo_bytes = ?,
           comprovativo_em = ?, estado = CASE WHEN estado = 'pedido' THEN 'comprovativo_recebido' ELSE estado END,
           atualizado_em = ?
     WHERE id = ?`,
  ).run(ficheiro, mimeType, bytes.length, now, now, row.id);
  if (anterior && anterior !== ficheiro) {
    fs.rmSync(path.join(dir, anterior), { force: true });
  }
  return { ok: true, bytes: bytes.length, mimeType, recebidoEm: now };
}

/** Lê o comprovativo do disco. Devolve { data, mimeType } ou null. */
export function readProof(db, config, id) {
  const row = db.prepare('SELECT comprovativo_ficheiro, comprovativo_mime FROM license_requests WHERE id = ?').get(id);
  if (!row || !row.comprovativo_ficheiro) return null;
  const caminho = path.join(proofDir(config), path.basename(row.comprovativo_ficheiro));
  if (!fs.existsSync(caminho)) return null;
  return { data: fs.readFileSync(caminho), mimeType: row.comprovativo_mime || 'application/octet-stream' };
}

// ---------- aprovação, entrega e recusa ----------

export function markPaid(db, config, id, adminId) {
  const row = db.prepare('SELECT * FROM license_requests WHERE id = ?').get(id);
  if (!row) return { error: 'not_found' };
  if (!['pedido', 'comprovativo_recebido'].includes(row.estado)) return { error: 'estado' };
  db.prepare("UPDATE license_requests SET estado = 'pago', atualizado_em = ? WHERE id = ?").run(nowIso(), id);
  audit(db, { adminUserId: adminId, acao: 'pedido.pago', alvoTipo: 'pedido', alvoId: id });
  return { ok: true };
}

export function rejectRequest(db, id, { nota, adminId }) {
  const row = db.prepare('SELECT * FROM license_requests WHERE id = ?').get(id);
  if (!row) return { error: 'not_found' };
  if (['aprovado', 'entregue'].includes(row.estado)) return { error: 'estado' };
  db.prepare("UPDATE license_requests SET estado = 'recusado', nota_recusa = ?, atualizado_em = ? WHERE id = ?").run(
    nota,
    nowIso(),
    id,
  );
  audit(db, { adminUserId: adminId, acao: 'pedido.recusado', alvoTipo: 'pedido', alvoId: id, detalhe: { nota } });
  return { ok: true };
}

/**
 * Aprova: cria conta com quota do pacote, emite a licença Ed25519 ligada a esse utilizador
 * e entrega as credenciais por email (ou deixa a mensagem pronta ao admin).
 */
export async function approveRequest({ db, config, keys, mailer, id, adminId }) {
  const row = db.prepare('SELECT * FROM license_requests WHERE id = ?').get(id);
  if (!row) return { error: 'not_found' };
  if (!['pedido', 'comprovativo_recebido', 'pago'].includes(row.estado)) return { error: 'estado' };
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(row.email);
  if (existing) return { error: 'email_taken' };

  const password = temporaryPassword();
  const passwordHash = await hashPassword(password);
  const userId = randomId('usr');
  const licenseId = randomId('lic');
  const quotaBytes = row.package_gb * GIB;
  const now = nowIso();
  const pkg = db.prepare('SELECT * FROM packages WHERE id = ?').get(row.package_id);
  const plano = planoDaBase(pkg);
  const ciclo = row.package_ciclo || 'anual';
  // Licença anual (ou mensal): a validade é o que se paga, e o pacote diz o que se pode.
  const dias = ciclo === 'mensal' ? 30 : 365;
  const expiraEm = new Date(Date.now() + dias * 24 * 60 * 60 * 1000).toISOString();
  const dispositivos = (plano && plano.limites && plano.limites.dispositivos) || 1;

  const emitir = () => {
    const license = {
      id: licenseId,
      plan: 'annual',
      max_devices: dispositivos,
      expires_at: expiraEm,
      created_at: now,
      customer_name: row.nome,
      customer_email: row.email,
      user_id: userId,
      package_gb: row.package_gb,
    };
    const issued = issueLicenseCode(keys, license, { sub: userId, pkg: row.package_gb });
    db.prepare(
      `INSERT INTO licenses
         (id, key_prefix, plan, status, max_devices, expires_at, customer_name, customer_email,
          created_at, updated_at, user_id, package_gb, package_id, ciclo)
       VALUES (?, ?, 'annual', 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      licenseId,
      issued.keyPrefix,
      dispositivos,
      expiraEm,
      row.nome,
      row.email,
      now,
      now,
      userId,
      row.package_gb,
      row.package_id,
      ciclo,
    );
    db.prepare(
      `INSERT INTO users (id, email, password_hash, display_name, role, created_at, quota_bytes, license_id, must_change_password)
       VALUES (?, ?, ?, ?, 'user', ?, ?, ?, 1)`,
    ).run(userId, row.email, passwordHash, row.nome, now, quotaBytes, licenseId);
    return issued.code;
  };

  const codigo = db.transaction(emitir)();

  const mensagem = credentialsEmail({
    nome: row.nome,
    email: row.email,
    referencia: row.referencia,
    gb: row.package_gb,
    palavraPasse: password,
    appUrl: config.appPublicUrl,
    licenca: codigo,
    plano: row.package_nome,
    ciclo,
    validoAte: expiraEm,
  });
  let entregue = false;
  try {
    const result = await mailer.send({ to: row.email, ...mensagem });
    entregue = Boolean(result && result.sent);
  } catch {
    entregue = false;
  }

  db.prepare(
    `UPDATE license_requests
       SET estado = ?, entrega_estado = ?, entrega_mensagem = ?, entrega_em = ?,
           user_id = ?, license_id = ?, atualizado_em = ?, aprovado_em = ?
     WHERE id = ?`,
  ).run(
    entregue ? 'entregue' : 'aprovado',
    entregue ? 'enviado' : 'por_enviar',
    entregue ? null : mensagem.text,
    entregue ? now : null,
    userId,
    licenseId,
    now,
    now,
    id,
  );
  audit(db, {
    adminUserId: adminId,
    acao: 'pedido.aprovado',
    alvoTipo: 'pedido',
    alvoId: id,
    detalhe: { pacoteGb: row.package_gb, entregue },
  });

  return {
    ok: true,
    entregue,
    conta: { id: userId, quotaBytes },
    licenca: {
      id: licenseId,
      plan: 'annual',
      ciclo,
      gb: row.package_gb,
      expiraEm,
      codigo: entregue ? null : codigo,
    },
    mensagem: entregue ? null : mensagem.text,
  };
}

/** Segunda tentativa de entrega (por exemplo quando o SMTP passou a estar configurado). */
export async function resendCredentials({ db, config, keys, mailer, id, adminId }) {
  const row = db.prepare('SELECT * FROM license_requests WHERE id = ?').get(id);
  if (!row) return { error: 'not_found' };
  if (!row.user_id) return { error: 'estado' };
  // A palavra-passe temporária só existe na mensagem guardada; reemitir exige repor.
  if (!row.entrega_mensagem) return { error: 'sem_mensagem' };
  const mensagem = { subject: `O Livro Vivo — credenciais do pedido ${row.referencia}`, text: row.entrega_mensagem };
  let entregue = false;
  try {
    const result = await mailer.send({ to: row.email, ...mensagem });
    entregue = Boolean(result && result.sent);
  } catch {
    entregue = false;
  }
  if (entregue) {
    db.prepare(
      "UPDATE license_requests SET estado = 'entregue', entrega_estado = 'enviado', entrega_em = ?, atualizado_em = ? WHERE id = ?",
    ).run(nowIso(), nowIso(), id);
    audit(db, { adminUserId: adminId, acao: 'pedido.entregue', alvoTipo: 'pedido', alvoId: id });
  }
  void keys;
  return { ok: true, entregue };
}

/** Repõe a palavra-passe de uma conta e envia-a. Nunca lê dados do cliente. */
export async function resetAccountPassword({ db, config, mailer, userId, adminId }) {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!user) return { error: 'not_found' };
  const password = temporaryPassword();
  const hash = await hashPassword(password);
  const now = nowIso();
  db.prepare('UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?').run(hash, user.id);
  // Sessões antigas deixam de valer: quem tinha a palavra-passe antiga não fica dentro.
  db.prepare('UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(now, user.id);
  const mensagem = resetEmail({
    nome: user.display_name,
    email: user.email,
    palavraPasse: password,
    appUrl: config.appPublicUrl,
  });
  let entregue = false;
  try {
    const result = await mailer.send({ to: user.email, ...mensagem });
    entregue = Boolean(result && result.sent);
  } catch {
    entregue = false;
  }
  audit(db, { adminUserId: adminId, acao: 'conta.palavra_passe_reposta', alvoTipo: 'conta', alvoId: user.id, detalhe: { entregue } });
  return { ok: true, entregue, mensagem: entregue ? null : mensagem.text };
}

// ---------- contas ----------

export function listAccounts(db, { q = '', limit = 50, offset = 0 } = {}) {
  const where = ["u.role = 'user'"];
  const params = [];
  if (q) {
    where.push('(u.email LIKE ? OR u.display_name LIKE ?)');
    params.push(`%${q}%`, `%${q}%`);
  }
  const whereSql = `WHERE ${where.join(' AND ')}`;
  const total = db.prepare(`SELECT COUNT(*) AS c FROM users u ${whereSql}`).get(...params).c;
  const rows = db
    .prepare(
      `SELECT u.id, u.email, u.display_name, u.created_at, u.quota_bytes, u.license_id,
              s.size AS consumo, s.updated_at AS sync_em,
              l.package_gb, l.plan
         FROM users u
         LEFT JOIN sync_snapshots s ON s.user_id = u.id
         LEFT JOIN licenses l ON l.id = u.license_id
         ${whereSql}
        ORDER BY u.created_at DESC LIMIT ? OFFSET ?`,
    )
    .all(...params, limit, offset);
  return {
    total,
    accounts: rows.map((r) => ({
      id: r.id,
      email: r.email,
      nome: r.display_name,
      criadoEm: r.created_at,
      quotaBytes: r.quota_bytes,
      consumoBytes: r.consumo || 0,
      sincronizadoEm: r.sync_em,
      pacoteGb: r.package_gb,
      plano: r.plan,
      licenseId: r.license_id,
    })),
  };
}

export function setAccountQuota(db, userId, quotaBytes) {
  const user = db.prepare('SELECT id FROM users WHERE id = ?').get(userId);
  if (!user) return false;
  db.prepare('UPDATE users SET quota_bytes = ? WHERE id = ?').run(quotaBytes, userId);
  return true;
}

// ---------- definições ----------

export function settingsView(db) {
  return {
    pagamento: {
      iban: getSetting(db, SETTING_KEYS.paymentIban),
      entidade: getSetting(db, SETTING_KEYS.paymentEntity),
      titular: getSetting(db, SETTING_KEYS.paymentHolder),
      nota: getSetting(db, SETTING_KEYS.paymentNote),
    },
    referencia: { prefixo: referencePrefixOf(db) },
  };
}

export function updateSettings(db, changes, adminId) {
  if (changes.pagamento && typeof changes.pagamento === 'object') {
    const map = {
      iban: SETTING_KEYS.paymentIban,
      entidade: SETTING_KEYS.paymentEntity,
      titular: SETTING_KEYS.paymentHolder,
      nota: SETTING_KEYS.paymentNote,
    };
    Object.entries(map).forEach(([key, setting]) => {
      if (changes.pagamento[key] === undefined) return;
      setSetting(db, setting, String(changes.pagamento[key] ?? '').slice(0, 200));
    });
  }
  if (changes.referencia && typeof changes.referencia === 'object' && changes.referencia.prefixo !== undefined) {
    const prefixo = String(changes.referencia.prefixo || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 8);
    if (prefixo) setSetting(db, SETTING_KEYS.referencePrefix, prefixo);
  }
  audit(db, { adminUserId: adminId, acao: 'definicoes.atualizadas', alvoTipo: 'definicoes' });
  return settingsView(db);
}

export function auditEntries(db, { limit = 100, offset = 0 } = {}) {
  const total = db.prepare('SELECT COUNT(*) AS c FROM admin_audit').get().c;
  const rows = db
    .prepare('SELECT * FROM admin_audit ORDER BY criado_em DESC LIMIT ? OFFSET ?')
    .all(limit, offset);
  return {
    total,
    entries: rows.map((r) => ({
      id: r.id,
      adminUserId: r.admin_user_id,
      acao: r.acao,
      alvoTipo: r.alvo_tipo,
      alvoId: r.alvo_id,
      detalhe: (() => {
        try {
          return JSON.parse(r.detalhe_json);
        } catch {
          return {};
        }
      })(),
      criadoEm: r.criado_em,
    })),
  };
}
