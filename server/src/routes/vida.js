// Vida Digital — contrato §12: pesquisa do nome, achados guardados e marcação.
import { nowIso, randomId } from '../crypto.js';
import { errors } from '../errors.js';
import { isNonEmptyString } from '../http.js';
import { requireUser } from './auth.js';
import { VEREDICTOS } from '../vida/index.js';

const MAX_CONTEXT = 300;
const MAX_SEARCHES = 50;

function publicFinding(row) {
  return {
    id: row.id,
    searchId: row.search_id,
    tipo: row.tipo,
    titulo: row.titulo,
    url: row.url,
    fonte: row.fonte,
    dominio: row.dominio,
    dataPublicacao: row.data_publicacao,
    resumo: row.resumo,
    imagemUrl: row.imagem_url,
    veredicto: row.veredicto || '',
    marcadoEm: row.marcado_em || '',
  };
}

function countsOf(findings) {
  const counts = { total: findings.length, porMarcar: 0, verdadeiro: 0, especulacao: 0, falso: 0 };
  findings.forEach((f) => {
    if (f.veredicto) counts[f.veredicto] += 1;
    else counts.porMarcar += 1;
  });
  return counts;
}

function publicSearch(row, counts) {
  return {
    id: row.id,
    fullName: row.full_name,
    context: row.contexto || '',
    status: row.estado,
    summary: row.resumo || '',
    createdAt: row.criada_em,
    counts,
  };
}

const findingsOf = (db, searchId) =>
  db.prepare('SELECT * FROM vida_findings WHERE search_id = ? ORDER BY rowid').all(searchId);

const ownedSearch = (db, userId, id) =>
  db.prepare('SELECT * FROM vida_searches WHERE id = ? AND user_id = ?').get(id, userId);

function validate(body) {
  const fields = {};
  if (!isNonEmptyString(body.fullName, 2, 120)) fields.fullName = '2–120 caracteres.';
  if (body.context !== undefined && body.context !== null && !isNonEmptyString(body.context, 0, MAX_CONTEXT)) {
    fields.context = `Até ${MAX_CONTEXT} caracteres.`;
  }
  if (Object.keys(fields).length) throw errors.validationError('Dados inválidos.', fields);
  return {
    fullName: String(body.fullName).trim(),
    context: String(body.context || '').trim(),
  };
}

/** POST /api/v1/vida/search */
export async function createSearch(ctx) {
  const user = requireUser(ctx);
  const quotas = ctx.quotas();
  quotas.exigir('vidaDigital');
  quotas.verificar('pesquisasVida');
  const { fullName, context } = validate(ctx.body);
  const result = await ctx.vida.run({ fullName, context });
  quotas.registar('pesquisasVida');

  const id = randomId('vs');
  const criadaEm = nowIso();
  const insertSearch = ctx.db.prepare(
    `INSERT INTO vida_searches (id, user_id, full_name, contexto, criada_em, estado, resumo)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertFinding = ctx.db.prepare(
    `INSERT INTO vida_findings
       (id, search_id, tipo, titulo, url, fonte, dominio, data_publicacao, resumo, imagem_url, veredicto, marcado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', '')`,
  );
  const save = ctx.db.transaction((findings) => {
    insertSearch.run(id, user.id, fullName, context, criadaEm, result.estado, result.resumo);
    findings.forEach((f) =>
      insertFinding.run(
        randomId('vf'),
        id,
        f.tipo,
        f.titulo,
        f.url,
        f.fonte,
        f.dominio,
        f.dataPublicacao,
        f.resumo,
        f.imagemUrl,
      ),
    );
  });
  save(result.findings);

  const rows = findingsOf(ctx.db, id);
  const findings = rows.map(publicFinding);
  return {
    status: 201,
    body: {
      search: publicSearch(
        { id, full_name: fullName, contexto: context, estado: result.estado, resumo: result.resumo, criada_em: criadaEm },
        countsOf(findings),
      ),
      findings,
      discarded: result.descartados,
      failed: result.falhas,
    },
  };
}

/** GET /api/v1/vida/searches */
export async function listSearches(ctx) {
  const user = requireUser(ctx);
  const rows = ctx.db
    .prepare(
      `SELECT s.*, 
              (SELECT COUNT(*) FROM vida_findings f WHERE f.search_id = s.id) AS total,
              (SELECT COUNT(*) FROM vida_findings f WHERE f.search_id = s.id AND f.veredicto = '') AS por_marcar,
              (SELECT COUNT(*) FROM vida_findings f WHERE f.search_id = s.id AND f.veredicto = 'verdadeiro') AS verdadeiro,
              (SELECT COUNT(*) FROM vida_findings f WHERE f.search_id = s.id AND f.veredicto = 'especulacao') AS especulacao,
              (SELECT COUNT(*) FROM vida_findings f WHERE f.search_id = s.id AND f.veredicto = 'falso') AS falso
         FROM vida_searches s
        WHERE s.user_id = ?
        ORDER BY s.criada_em DESC, s.rowid DESC
        LIMIT ?`,
    )
    .all(user.id, MAX_SEARCHES);
  return {
    status: 200,
    body: {
      searches: rows.map((row) =>
        publicSearch(row, {
          total: row.total,
          porMarcar: row.por_marcar,
          verdadeiro: row.verdadeiro,
          especulacao: row.especulacao,
          falso: row.falso,
        }),
      ),
    },
  };
}

/** GET /api/v1/vida/searches/:id */
export async function getSearch(ctx) {
  const user = requireUser(ctx);
  const row = ownedSearch(ctx.db, user.id, ctx.params.id);
  if (!row) throw errors.notFound('Pesquisa não encontrada.');
  const findings = findingsOf(ctx.db, row.id).map(publicFinding);
  return { status: 200, body: { search: publicSearch(row, countsOf(findings)), findings } };
}

/** PATCH /api/v1/vida/findings/:id */
export async function patchFinding(ctx) {
  const user = requireUser(ctx);
  const veredicto = ctx.body.veredicto == null ? '' : String(ctx.body.veredicto);
  if (veredicto !== '' && !VEREDICTOS.includes(veredicto)) {
    throw errors.validationError('Dados inválidos.', {
      veredicto: 'verdadeiro, especulacao, falso ou vazio.',
    });
  }
  const row = ctx.db
    .prepare(
      `SELECT f.* FROM vida_findings f
         JOIN vida_searches s ON s.id = f.search_id
        WHERE f.id = ? AND s.user_id = ?`,
    )
    .get(ctx.params.id, user.id);
  if (!row) throw errors.notFound('Achado não encontrado.');

  const marcadoEm = veredicto ? nowIso() : '';
  ctx.db
    .prepare('UPDATE vida_findings SET veredicto = ?, marcado_em = ? WHERE id = ?')
    .run(veredicto, marcadoEm, row.id);
  const updated = ctx.db.prepare('SELECT * FROM vida_findings WHERE id = ?').get(row.id);
  return { status: 200, body: { finding: publicFinding(updated) } };
}

/** DELETE /api/v1/vida/searches/:id */
export async function deleteSearch(ctx) {
  const user = requireUser(ctx);
  const result = ctx.db
    .prepare('DELETE FROM vida_searches WHERE id = ? AND user_id = ?')
    .run(ctx.params.id, user.id);
  if (!result.changes) throw errors.notFound('Pesquisa não encontrada.');
  return { status: 204 };
}
