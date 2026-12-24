/** Conversão do estado `livroVivo:v1` para o formato atual. Função pura. */
import { cleanRecord, emptySnapshot } from './schema.js';
import { hashText } from './illustration.js';

/** Parece um estado da v1? */
export const isV1State = (v) =>
  Boolean(v && typeof v === 'object' && !v.format && v.profile && v.profile.fullName !== undefined);

/**
 * Os ids da v1 são mantidos; onde não havia id, deriva-se do conteúdo.
 * Assim, repetir a migração produz sempre os mesmos registos.
 * @param {object} v1 conteúdo de localStorage['livroVivo:v1']
 * @param {unknown} studioNotes conteúdo de localStorage['livroVivo:estudioNotes']
 */
export function convertV1(v1, studioNotes = []) {
  const snapshot = emptySnapshot();
  const skipped = [];
  const stampOf = (r) =>
    r.date || r.createdAt || r.submittedAt || v1.profile.createdAt || '2026-01-01T00:00:00.000Z';
  const idOf = (prefix, r) =>
    /^[\w:.-]{1,200}$/.test(r.id || '')
      ? r.id
      : `${prefix}_v1_${hashText(JSON.stringify(r)).toString(16)}`;

  const add = (collection, raw) => {
    try {
      snapshot[collection].push(cleanRecord(collection, raw));
    } catch (error) {
      skipped.push({ collection, reason: error.message, raw });
    }
  };
  const each = (key, prefix, map = (r) => r) =>
    (Array.isArray(v1[key]) ? v1[key] : []).forEach((r) => {
      if (!r || typeof r !== 'object') return;
      add(key, map({ ...r, id: idOf(prefix, r), updatedAt: stampOf(r) }));
    });

  add('profile', {
    ...v1.profile,
    id: 'profile',
    zodiacEnabled: Boolean(v1.profile.zodiacEnabled),
    updatedAt: stampOf(v1.profile),
  });
  each('memories', 'm', (m) => ({ ...m, title: m.title || 'Sem título' }));
  // Na v1 todas as pessoas entravam no Livro: mantém-se o que o utilizador já via.
  each('people', 'p', (p) => ({ ...p, inBook: true }));
  each('bens', 'b');
  each('audio', 'a', (a) => ({ ...a, blobId: a.id }));
  each('collaborators', 'c', (c) => ({
    ...c,
    contributions: (c.contributions || []).map((x) => ({
      ...x,
      id: idOf('ct', x),
      updatedAt: stampOf(x),
    })),
  }));
  (Array.isArray(studioNotes) ? studioNotes : []).forEach((n) => {
    const note = typeof n === 'string' ? { text: n } : n || {};
    const createdAt = stampOf(note);
    add('notes', { ...note, id: idOf('n', note), createdAt, updatedAt: createdAt });
  });
  if (v1.vidaPlan) {
    add('vida', { ...v1.vidaPlan, id: 'vida', updatedAt: v1.vidaPlan.generatedAt || stampOf({}) });
  }

  const will = v1.ethicalWill;
  return {
    snapshot,
    skipped,
    auth: {
      passwordHash: v1.profile.passwordHash || '',
      passwordSalt: v1.profile.passwordSalt || '',
    },
    // A v1 guardava o texto em claro: tem de ser selado pelo autor, com uma palavra-passe nova.
    legacyWill:
      will && will.content
        ? {
            content: String(will.content),
            recipient: String(will.recipient || ''),
            openDate: String(will.openDate || ''),
          }
        : null,
  };
}
