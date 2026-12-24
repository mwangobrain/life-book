/**
 * Fusão de duas cópias dos dados (este dispositivo e a remota). Funções puras.
 *
 * Regra: por registo, ganha a alteração com `updatedAt` mais recente. Uma eliminação vale
 * como uma alteração. Se os dois lados mudaram o mesmo registo desde a última sincronização,
 * ou se as datas empatam com conteúdo diferente, a versão que perde vai para `conflicts`; nada desaparece em silêncio.
 */
import { COLLECTIONS, emptySnapshot } from './schema.js';

const stampOf = (record) => (record && record.updatedAt) || '';

/** JSON com as chaves ordenadas: iguais em conteúdo ⇒ iguais em texto. */
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .filter((k) => value[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
}

/** Texto canónico de um snapshot, independente da ordem dos registos. */
export function canonicalSnapshot(snapshot) {
  const byId = (a, b) => (a.id < b.id ? -1 : 1);
  return canonical(
    Object.fromEntries(
      [...COLLECTIONS, 'tombstones'].map((c) => [c, [...(snapshot[c] || [])].sort(byId)]),
    ),
  );
}

/** Mais recente dos dois; em empate, escolha estável e igual em todos os dispositivos. */
function newest(x, y) {
  if (stampOf(x) !== stampOf(y)) return stampOf(y) > stampOf(x) ? y : x;
  return canonical(y) > canonical(x) ? y : x;
}

const mapById = (records) => new Map((records || []).map((r) => [r.id, r]));

function mergeContributions(a, b) {
  const map = mapById(a);
  (b || []).forEach((c) => map.set(c.id, map.has(c.id) ? newest(map.get(c.id), c) : c));
  return [...map.values()].sort((x, y) => (x.submittedAt + x.id < y.submittedAt + y.id ? -1 : 1));
}

/** Conteúdo que conta para decidir se houve conflito. */
const essence = (record) => canonical({ ...record, updatedAt: '', contributions: undefined });

function conflictCopy(collection, record) {
  return {
    id: `${collection}:${record.id}:${stampOf(record)}`,
    updatedAt: stampOf(record),
    collection,
    recordId: record.id,
    record,
  };
}

/**
 * @param {object} local
 * @param {object} remote
 * @param {Map<string, string>} pending alterações locais ainda não enviadas:
 *   `coleção:id` → `updatedAt` que o registo tinha na última sincronização ('' se é novo)
 */
export function mergeSnapshots(local, remote, pending = new Map()) {
  const out = emptySnapshot();
  const conflicts = [];

  const deletions = new Map();
  [...(local.tombstones || []), ...(remote.tombstones || [])].forEach(({ id, deletedAt }) => {
    if (deletedAt > (deletions.get(id) || '')) deletions.set(id, deletedAt);
  });

  COLLECTIONS.forEach((name) => {
    const ours = mapById(local[name]);
    const theirs = mapById(remote[name]);
    new Set([...ours.keys(), ...theirs.keys()]).forEach((id) => {
      const key = `${name}:${id}`;
      const a = ours.get(id);
      const b = theirs.get(id);
      const localChanged = pending.has(key);
      const remoteChanged = localChanged && b && stampOf(b) !== pending.get(key);

      let winner = a && b ? newest(a, b) : a || b;
      if (a && b) {
        const loser = winner === a ? b : a;
        const tied = stampOf(a) === stampOf(b);
        if ((tied || (localChanged && remoteChanged)) && essence(a) !== essence(b)) {
          conflicts.push(conflictCopy(name, loser));
        }
        if (name === 'collaborators') {
          winner = {
            ...winner,
            contributions: mergeContributions(a.contributions, b.contributions),
          };
        }
      }

      const deletedAt = deletions.get(key);
      if (deletedAt !== undefined && deletedAt >= stampOf(winner)) {
        // Apagado de um lado e editado do outro: a edição fica guardada como versão.
        const editedHere = localChanged && a && !b;
        const editedThere = remoteChanged && !a;
        if ((editedHere || editedThere) && name !== 'conflicts') {
          conflicts.push(conflictCopy(name, winner));
        }
        return;
      }
      deletions.delete(key);
      out[name].push(winner);
    });
  });

  const known = new Set(out.conflicts.map((c) => c.id));
  conflicts.forEach((c) => {
    if (!known.has(c.id) && !deletions.has(`conflicts:${c.id}`)) out.conflicts.push(c);
  });
  out.tombstones = [...deletions].map(([id, deletedAt]) => ({ id, deletedAt }));
  return out;
}

/**
 * Restaura uma cópia de segurança por cima dos dados atuais, sem perder nada:
 * o que falta volta (mesmo que tenha sido apagado); no que existe, ganha o mais recente.
 */
export function restoreSnapshot(local, backup, now = new Date()) {
  const stamp = now.toISOString();
  const pending = new Map();
  const incoming = emptySnapshot();
  COLLECTIONS.forEach((name) => {
    const ours = mapById(local[name]);
    ours.forEach((_, id) => pending.set(`${name}:${id}`, ''));
    // A cópia pode ser de outro dispositivo: o perfil aberto mantém-se.
    if (name === 'profile' && ours.size) return;
    incoming[name] = backup[name].map((r) => (ours.has(r.id) ? r : { ...r, updatedAt: stamp }));
  });
  return mergeSnapshots(local, incoming, pending);
}
