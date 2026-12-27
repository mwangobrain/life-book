// Quotas dos pacotes (§15.9): o que custa dinheiro de fora tem um limite por mês.
// A regra é simples e dita em voz alta: verificar antes de gastar, registar só quando a
// coisa aconteceu. Uma tentativa que falha não gasta quota a ninguém.
import { errors } from '../errors.js';
import { planoDaBase, FUNCIONALIDADES } from './planos.js';

/** Período do contador: o mês em UTC, `2026-12`. */
export const periodoDe = (now = new Date()) => now.toISOString().slice(0, 7);

/**
 * O que este utilizador pode fazer: o plano da licença ativa e os seus limites.
 * Sem licença (contas antigas, administrador) devolve `null` — e `null` quer dizer
 * «sem limite imposto por pacote», para não fechar portas que já estavam abertas.
 */
export function planoDoUtilizador(db, userId) {
  if (!userId) return null;
  const user = db.prepare('SELECT id, role, license_id FROM users WHERE id = ?').get(userId);
  if (!user || user.role === 'admin') return null;
  const linhas = user.license_id
    ? db
        .prepare(
          `SELECT p.id AS id, p.nome AS nome, p.descricao AS descricao, p.ordem AS ordem,
                  p.gb AS gb, p.moeda AS moeda, p.preco_anual_centavos AS preco_anual_centavos,
                  p.preco_mensal_centavos AS preco_mensal_centavos, p.inclui_json AS inclui_json,
                  p.limites_json AS limites_json, l.id AS license_id
             FROM licenses l
             LEFT JOIN packages p ON p.id = l.package_id
            WHERE l.id = ? AND l.status = 'active'`,
        )
        .all(user.license_id)
    : [];
  const licenca = linhas[0];
  // Licença sem pacote (emitida antes dos planos por funcionalidades): só o espaço manda.
  if (!licenca) return null;
  const plano = licenca.nome ? planoDaBase(licenca) : null;
  if (!plano) {
    return { id: null, nome: 'Licença antiga', limites: {}, inclui: {} };
  }
  return plano;
}

export function usoDoMes(db, userId, funcionalidade, now = new Date()) {
  const row = db
    .prepare(
      'SELECT contagem FROM usage_counters WHERE user_id = ? AND funcionalidade = ? AND periodo = ?',
    )
    .get(userId, funcionalidade, periodoDe(now));
  return row ? row.contagem : 0;
}

export function registarUso(db, userId, funcionalidade, now = new Date()) {
  db.prepare(
    `INSERT INTO usage_counters (user_id, funcionalidade, periodo, contagem)
     VALUES (?, ?, ?, 1)
     ON CONFLICT (user_id, funcionalidade, periodo)
     DO UPDATE SET contagem = contagem + 1`,
  ).run(userId, funcionalidade, periodoDe(now));
}

/**
 * Confere se ainda cabe no plano. Lança `402 plan_limit` quando não cabe.
 * @returns {{limite: number|null, usado: number, plano: object|null}}
 */
export function verificarQuota(db, userId, funcionalidade, now = new Date()) {
  const plano = planoDoUtilizador(db, userId);
  const limites = (plano && plano.limites) || {};
  const limite = Object.prototype.hasOwnProperty.call(limites, funcionalidade)
    ? limites[funcionalidade]
    : null;
  const usado = usoDoMes(db, userId, funcionalidade, now);
  if (limite !== null && limite !== undefined && usado >= limite) {
    throw errors.planLimit({
      funcionalidade,
      descricao: FUNCIONALIDADES[funcionalidade] || funcionalidade,
      limite,
      plano: plano ? plano.nome : '',
    });
  }
  return { limite: limite ?? null, usado, plano };
}

/** Uma funcionalidade que o plano não inclui de todo (`inclui.feature === false`). */
export function exigirFuncionalidade(db, userId, chave) {
  const plano = planoDoUtilizador(db, userId);
  if (!plano || !plano.inclui) return;
  if (plano.inclui[chave] === false) {
    throw errors.planLimit({
      funcionalidade: chave,
      descricao: 'Esta funcionalidade não faz parte do teu pacote.',
      limite: 0,
      plano: plano.nome,
    });
  }
}

/** Liga ao pedido: `ctx.quotas.consumir('pesquisasVida')` antes, `.registar()` depois. */
export function quotasDe(ctx) {
  const userId = ctx.user && ctx.user.id ? ctx.user.id : null;
  return {
    plano: () => planoDoUtilizador(ctx.db, userId),
    uso: (funcionalidade) => usoDoMes(ctx.db, userId, funcionalidade),
    exigir: (chave) => exigirFuncionalidade(ctx.db, userId, chave),
    verificar: (funcionalidade) => verificarQuota(ctx.db, userId, funcionalidade),
    registar: (funcionalidade) => {
      if (userId) registarUso(ctx.db, userId, funcionalidade);
    },
    resumo: () => {
      const plano = planoDoUtilizador(ctx.db, userId);
      if (!plano) return { plano: null, limites: {}, uso: {} };
      const uso = Object.fromEntries(
        Object.keys(plano.limites || {}).map((f) => [f, usoDoMes(ctx.db, userId, f)]),
      );
      return { plano: { id: plano.id, nome: plano.nome }, limites: plano.limites, uso };
    },
  };
}

/** Uso do mês por funcionalidade, para o painel e para a app mostrar o que resta. */
export function resumoDoUso(db, userId, now = new Date()) {
  const plano = planoDoUtilizador(db, userId);
  const limites = (plano && plano.limites) || {};
  const uso = Object.fromEntries(
    Object.keys(limites).map((f) => [f, usoDoMes(db, userId, f, now)]),
  );
  return { plano: plano ? { id: plano.id, nome: plano.nome } : null, limites, uso };
}
