// Definições do negócio que o admin altera sem deploy (§15).
// Ficam na tabela `settings`, chave/valor em texto; os valores de ambiente só semeiam.
import { nowIso } from './crypto.js';

export const SETTING_KEYS = Object.freeze({
  paymentIban: 'pagamento.iban',
  paymentEntity: 'pagamento.entidade',
  paymentHolder: 'pagamento.titular',
  paymentNote: 'pagamento.nota',
  referencePrefix: 'referencia.prefixo',
});

export const PUBLIC_SETTING_KEYS = Object.freeze([
  SETTING_KEYS.paymentIban,
  SETTING_KEYS.paymentEntity,
  SETTING_KEYS.paymentHolder,
  SETTING_KEYS.paymentNote,
  SETTING_KEYS.referencePrefix,
]);

/** Cria as definições em falta a partir das variáveis de ambiente. */
export function seedSettings(db, config) {
  const insert = db.prepare(
    'INSERT OR IGNORE INTO settings (chave, valor, atualizado_em) VALUES (?, ?, ?)',
  );
  const now = nowIso();
  insert.run(SETTING_KEYS.paymentIban, config.paymentIban || '', now);
  insert.run(SETTING_KEYS.paymentEntity, config.paymentEntity || '', now);
  insert.run(SETTING_KEYS.paymentHolder, config.paymentHolder || '', now);
  insert.run(SETTING_KEYS.paymentNote, config.paymentNote || '', now);
  insert.run(SETTING_KEYS.referencePrefix, config.referencePrefix || 'LV', now);
}

export function getSetting(db, chave) {
  const row = db.prepare('SELECT valor FROM settings WHERE chave = ?').get(chave);
  return row ? row.valor : '';
}

export function setSetting(db, chave, valor) {
  db.prepare(
    `INSERT INTO settings (chave, valor, atualizado_em) VALUES (?, ?, ?)
     ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor, atualizado_em = excluded.atualizado_em`,
  ).run(chave, String(valor ?? ''), nowIso());
}

/** Dados de pagamento que o site mostra e o email repete. */
export function paymentDetails(db) {
  return {
    iban: getSetting(db, SETTING_KEYS.paymentIban),
    entidade: getSetting(db, SETTING_KEYS.paymentEntity),
    titular: getSetting(db, SETTING_KEYS.paymentHolder),
    nota: getSetting(db, SETTING_KEYS.paymentNote),
  };
}

export function referencePrefixOf(db) {
  const prefix = getSetting(db, SETTING_KEYS.referencePrefix).trim() || 'LV';
  return prefix.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'LV';
}

/**
 * Referência única: PREFIXO-ANO-SEQUÊNCIA (ex.: LV-2026-00042).
 * A sequência é anual e reinicia a cada ano; o contador vive na BD.
 */
export function nextReference(db, { prefix, year = new Date().getUTCFullYear() } = {}) {
  const letras = (prefix || referencePrefixOf(db)).trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const safePrefix = letras.slice(0, 8) || 'LV';
  const seq = db.transaction(() => {
    db.prepare('INSERT OR IGNORE INTO reference_counters (ano, proximo) VALUES (?, 1)').run(year);
    db.prepare('UPDATE reference_counters SET proximo = proximo + 1 WHERE ano = ?').run(year);
    return db.prepare('SELECT proximo FROM reference_counters WHERE ano = ?').get(year).proximo - 1;
  })();
  return `${safePrefix}-${year}-${String(seq).padStart(5, '0')}`;
}
