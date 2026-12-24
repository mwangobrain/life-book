// Vida Digital — contrato §13: fontes próprias, proposta de narrativa e decisão.
import { nowIso, randomId } from '../crypto.js';
import { errors } from '../errors.js';
import { isNonEmptyString } from '../http.js';
import { requireUser } from './auth.js';
import { ETAPAS, TIPOS_FONTE, cleanFacts } from '../vida/sources.js';

const MAX_URL = 2048;
const MAX_NOME = 200;
const MAX_TITULO = 200;
const MAX_NARRATIVA = 20000;
const MAX_LIST = 50;

const EMPTY_FACTS = () => ({ datas: [], pessoas: [], lugares: [], temas: [] });

function parseFacts(raw) {
  try {
    return cleanFacts(JSON.parse(raw || '{}'));
  } catch {
    return EMPTY_FACTS();
  }
}

function publicSource(row, { withText = false } = {}) {
  const source = {
    id: row.id,
    tipo: row.tipo,
    titulo: row.titulo,
    url: row.url,
    nome: row.nome,
    mime: row.mime,
    estado: row.estado,
    etapa: row.etapa,
    narrativa: row.narrativa,
    factos: parseFacts(row.factos_json),
    caracteres: row.caracteres,
    preview: String(row.texto || '').slice(0, 280),
    criadaEm: row.criada_em,
    atualizadaEm: row.atualizada_em,
    aprovadaEm: row.aprovada_em || '',
  };
  if (withText) source.texto = row.texto;
  return source;
}

const ownedSource = (db, userId, id) =>
  db.prepare('SELECT * FROM vida_sources WHERE id = ? AND user_id = ?').get(id, userId);

/** Data da memória: a primeira data dos factos que se consiga ler; senão a da fonte. */
function memoryDate(factos, criadaEm) {
  for (const value of factos.datas || []) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
  }
  return criadaEm;
}

/**
 * A memória que a aprovação cria no livro. O id deriva da fonte: aprovar em dois
 * dispositivos (ou repetir o pedido) grava sempre a mesma memória, nunca duplica.
 */
function memoryOf(row) {
  const factos = parseFacts(row.factos_json);
  return {
    id: `m_${row.id}`,
    stage: ETAPAS.includes(row.etapa) ? row.etapa : 'adulto',
    title: row.titulo || 'Fonte sem título',
    narrative: row.narrativa,
    people: factos.pessoas.join(', ').slice(0, 500),
    place: factos.lugares.join(', ').slice(0, 300),
    bens: '',
    emotions: [],
    date: memoryDate(factos, row.criada_em),
    source: row.url || row.nome || 'fonte',
  };
}

function decodeBase64(value, maxBytes) {
  if (typeof value !== 'string' || !value.trim()) {
    throw errors.validationError('Dados inválidos.', { conteudo: 'Falta o conteúdo do documento.' });
  }
  const clean = value
    .replace(/^data:[^;]+;base64,/, '')
    .replace(/\s+/g, '')
    .replace(/-/g, '+')
    .replace(/_/g, '/');
  const padded = clean + '='.repeat((4 - (clean.length % 4)) % 4);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(padded)) {
    throw errors.validationError('Dados inválidos.', { conteudo: 'O conteúdo não é base64 válido.' });
  }
  const buffer = Buffer.from(padded, 'base64');
  if (!buffer.length) {
    throw errors.validationError('Dados inválidos.', { conteudo: 'O documento está vazio.' });
  }
  if (buffer.length > maxBytes) {
    throw errors.payloadTooLarge(
      `O documento tem de ter no máximo ${Math.round(maxBytes / (1024 * 1024))} MB.`,
    );
  }
  return buffer;
}

function validateCreate(ctx) {
  const body = ctx.body || {};
  const tipo = String(body.tipo || '');
  if (!TIPOS_FONTE.includes(tipo)) {
    throw errors.validationError('Dados inválidos.', {
      tipo: `Um de: ${TIPOS_FONTE.join(', ')}.`,
    });
  }
  if (tipo === 'documento') {
    if (!isNonEmptyString(body.nome, 1, MAX_NOME)) {
      throw errors.validationError('Dados inválidos.', { nome: `1–${MAX_NOME} caracteres.` });
    }
    return {
      tipo,
      nome: String(body.nome).trim(),
      mime: String(body.mime || '').slice(0, 120),
      buffer: decodeBase64(body.conteudo, ctx.config.vidaMaxDocumentBytes),
    };
  }
  if (tipo === 'texto') {
    if (body.nome !== undefined && body.nome !== null && !isNonEmptyString(body.nome, 0, MAX_NOME)) {
      throw errors.validationError('Dados inválidos.', { nome: `Até ${MAX_NOME} caracteres.` });
    }
    if (!isNonEmptyString(body.texto, 1, ctx.config.vidaMaxSourceChars)) {
      throw errors.validationError('Dados inválidos.', {
        texto: `1–${ctx.config.vidaMaxSourceChars} caracteres.`,
      });
    }
    return {
      tipo,
      nome: String(body.nome || '').trim(),
      texto: String(body.texto),
    };
  }
  if (!isNonEmptyString(body.url, 1, MAX_URL)) {
    throw errors.validationError('Dados inválidos.', { url: `1–${MAX_URL} caracteres.` });
  }
  if (body.nome !== undefined && body.nome !== null && !isNonEmptyString(body.nome, 0, MAX_NOME)) {
    throw errors.validationError('Dados inválidos.', { nome: `Até ${MAX_NOME} caracteres.` });
  }
  return { tipo, url: String(body.url).trim(), nome: String(body.nome || '').trim() };
}

/** POST /api/v1/vida/sources */
export async function createSource(ctx) {
  const user = requireUser(ctx);
  const input = validateCreate(ctx);
  const result = await ctx.sources.run(input);

  const id = randomId('vsr');
  const criadaEm = nowIso();
  ctx.db
    .prepare(
      `INSERT INTO vida_sources
         (id, user_id, tipo, titulo, url, nome, mime, texto, caracteres, estado, etapa, narrativa,
          factos_json, criada_em, atualizada_em, aprovada_em)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'proposta', ?, ?, ?, ?, ?, '')`,
    )
    .run(
      id,
      user.id,
      result.tipo,
      result.titulo,
      result.url || '',
      result.nome || '',
      result.mime || '',
      result.texto,
      result.caracteres,
      result.etapa,
      result.narrativa,
      JSON.stringify(result.factos),
      criadaEm,
      criadaEm,
    );

  const row = ctx.db.prepare('SELECT * FROM vida_sources WHERE id = ?').get(id);
  return { status: 201, body: { source: publicSource(row) } };
}

/** GET /api/v1/vida/sources */
export async function listSources(ctx) {
  const user = requireUser(ctx);
  const rows = ctx.db
    .prepare(
      `SELECT * FROM vida_sources
        WHERE user_id = ?
        ORDER BY criada_em DESC, rowid DESC
        LIMIT ?`,
    )
    .all(user.id, MAX_LIST);
  return { status: 200, body: { sources: rows.map((row) => publicSource(row)) } };
}

/** GET /api/v1/vida/sources/:id */
export async function getSource(ctx) {
  const user = requireUser(ctx);
  const row = ownedSource(ctx.db, user.id, ctx.params.id);
  if (!row) throw errors.notFound('Fonte não encontrada.');
  return { status: 200, body: { source: publicSource(row, { withText: true }) } };
}

/** PATCH /api/v1/vida/sources/:id — só enquanto a proposta está por decidir. */
export async function patchSource(ctx) {
  const user = requireUser(ctx);
  const row = ownedSource(ctx.db, user.id, ctx.params.id);
  if (!row) throw errors.notFound('Fonte não encontrada.');
  if (row.estado !== 'proposta') throw errors.sourceLocked();

  const body = ctx.body || {};
  const fields = {};
  if (body.titulo !== undefined) {
    if (!isNonEmptyString(body.titulo, 1, MAX_TITULO)) fields.titulo = `1–${MAX_TITULO} caracteres.`;
  }
  if (body.narrativa !== undefined) {
    if (!isNonEmptyString(body.narrativa, 40, MAX_NARRATIVA)) {
      fields.narrativa = `40–${MAX_NARRATIVA} caracteres.`;
    }
  }
  if (body.etapa !== undefined && !ETAPAS.includes(body.etapa)) {
    fields.etapa = `Uma de: ${ETAPAS.join(', ')}.`;
  }
  if (Object.keys(fields).length) throw errors.validationError('Dados inválidos.', fields);

  const titulo = body.titulo !== undefined ? String(body.titulo).trim() : row.titulo;
  const narrativa =
    body.narrativa !== undefined ? String(body.narrativa).trim() : row.narrativa;
  const etapa = body.etapa !== undefined ? body.etapa : row.etapa;
  const factos =
    body.factos !== undefined ? cleanFacts(body.factos) : parseFacts(row.factos_json);

  ctx.db
    .prepare(
      `UPDATE vida_sources
          SET titulo = ?, narrativa = ?, etapa = ?, factos_json = ?, atualizada_em = ?
        WHERE id = ?`,
    )
    .run(titulo, narrativa, etapa, JSON.stringify(factos), nowIso(), row.id);

  const updated = ctx.db.prepare('SELECT * FROM vida_sources WHERE id = ?').get(row.id);
  return { status: 200, body: { source: publicSource(updated) } };
}

/** POST /api/v1/vida/sources/:id/approve */
export async function approveSource(ctx) {
  const user = requireUser(ctx);
  const row = ownedSource(ctx.db, user.id, ctx.params.id);
  if (!row) throw errors.notFound('Fonte não encontrada.');
  if (row.estado !== 'proposta') throw errors.sourceLocked();

  const agora = nowIso();
  ctx.db
    .prepare(
      `UPDATE vida_sources
          SET estado = 'aprovada', aprovada_em = ?, atualizada_em = ?
        WHERE id = ?`,
    )
    .run(agora, agora, row.id);
  const updated = ctx.db.prepare('SELECT * FROM vida_sources WHERE id = ?').get(row.id);
  return {
    status: 200,
    body: { source: publicSource(updated), memoria: memoryOf(updated) },
  };
}

/** POST /api/v1/vida/sources/:id/reject */
export async function rejectSource(ctx) {
  const user = requireUser(ctx);
  const row = ownedSource(ctx.db, user.id, ctx.params.id);
  if (!row) throw errors.notFound('Fonte não encontrada.');
  if (row.estado !== 'proposta') throw errors.sourceLocked();

  ctx.db
    .prepare("UPDATE vida_sources SET estado = 'rejeitada', atualizada_em = ? WHERE id = ?")
    .run(nowIso(), row.id);
  const updated = ctx.db.prepare('SELECT * FROM vida_sources WHERE id = ?').get(row.id);
  return { status: 200, body: { source: publicSource(updated) } };
}

/** DELETE /api/v1/vida/sources/:id — apaga a fonte e o texto guardado. */
export async function deleteSource(ctx) {
  const user = requireUser(ctx);
  const result = ctx.db
    .prepare('DELETE FROM vida_sources WHERE id = ? AND user_id = ?')
    .run(ctx.params.id, user.id);
  if (!result.changes) throw errors.notFound('Fonte não encontrada.');
  return { status: 204 };
}
