/**
 * Acesso aos dados de um perfil. O IndexedDB é a fonte de verdade: cada escrita é uma só
 * transação e a cópia em memória só muda depois de a gravação estar confirmada.
 */
import { COLLECTIONS, emptySnapshot, cleanRecord } from '../core/schema.js';
import { canonical } from '../core/merge.js';
import { done, finished, ofProfile } from './db.js';

const DATA_STORES = [...COLLECTIONS, 'tombstones', 'outbox'];
const strip = ({ profileId, ...record }) => record; // eslint-disable-line no-unused-vars

/** Carimbo sempre posterior ao anterior, mesmo que o relógio tenha recuado. */
function nextStamp(previous, now = Date.now()) {
  const before = previous ? Date.parse(previous) : NaN;
  return new Date(Number.isNaN(before) ? now : Math.max(now, before + 1)).toISOString();
}

/**
 * @typedef {object} Changes
 * @property {[string, object][]} [put] pares [coleção, registo]
 * @property {[string, string][]} [remove] pares [coleção, id]
 * @property {{id: string, blob: Blob}[]} [putBlobs]
 * @property {string[]} [removeBlobs]
 */

/** @param {IDBDatabase} db */
export function createRepository(db) {
  let profileId = null;
  let cache = emptySnapshot();
  let pendingCount = 0;
  const listeners = new Set();
  const channel =
    typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('livroVivo');
  const notify = (origin) => listeners.forEach((fn) => fn(origin));

  async function readAll(tx) {
    const snapshot = emptySnapshot();
    const range = ofProfile(profileId);
    const names = [...COLLECTIONS, 'tombstones'];
    const rows = await Promise.all(names.map((n) => done(tx.objectStore(n).getAll(range))));
    names.forEach((n, i) => {
      snapshot[n] = rows[i].map(strip);
    });
    const outbox = await done(tx.objectStore('outbox').getAll(range));
    return { snapshot, outbox };
  }

  async function reload(origin) {
    if (!profileId) return;
    const { snapshot, outbox } = await readAll(db.transaction(DATA_STORES));
    cache = snapshot;
    pendingCount = outbox.length;
    notify(origin);
  }

  if (channel) channel.onmessage = () => reload('other-tab');

  async function commitDone(origin) {
    await reload(origin);
    if (channel) channel.postMessage('changed');
  }

  /** Contador de silêncio: um ficheiro que chega da nuvem não volta a subir. */
  let silencio = 0;

  const repo = {
    /** Perfis existentes neste dispositivo. */
    accounts: () => done(db.transaction('accounts').objectStore('accounts').getAll()),

    async saveAccount(account) {
      const tx = db.transaction('accounts', 'readwrite');
      tx.objectStore('accounts').put(account);
      await finished(tx);
    },

    /** Passa a trabalhar com um perfil e carrega os seus dados. */
    async open(id) {
      profileId = id;
      await reload('open');
    },

    close() {
      profileId = null;
      cache = emptySnapshot();
      pendingCount = 0;
    },

    /** Subscreve alterações. `origin`: 'local' | 'other-tab' | 'sync' | 'open'. */
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    all: (collection) => [...cache[collection]],
    get: (collection, id) => cache[collection].find((r) => r.id === id) || null,
    profile: () => cache.profile[0] || null,
    pendingCount: () => pendingCount,
    snapshot: () => cache,

    /** Única porta de escrita. Grava tudo ou nada. @param {Changes} changes */
    async commit({ put = [], remove = [], putBlobs = [], removeBlobs = [] }) {
      if (!profileId) throw new Error('Nenhum perfil aberto.');
      const owner = profileId;
      // Validar e ler os blobs antes de abrir a transação: ela fecha se esperar por outra coisa.
      const records = put.map(([name, record]) => [name, cleanRecord(name, record)]);
      const blobs = await Promise.all(
        putBlobs.map(async ({ id, blob }) => ({
          profileId: owner,
          id,
          type: blob.type,
          bytes: await blob.arrayBuffer(),
        })),
      );
      const tx = db.transaction([...DATA_STORES, 'blobs'], 'readwrite');
      const committed = finished(tx);
      const outbox = tx.objectStore('outbox');
      const track = async (name, id, previous, at) => {
        const key = `${name}:${id}`;
        const entry = await done(outbox.get([owner, key]));
        const base = entry ? entry.base : (previous && previous.updatedAt) || '';
        outbox.put({ profileId: owner, id: key, at, base });
      };
      for (const [name, record] of records) {
        const store = tx.objectStore(name);
        const previous = await done(store.get([owner, record.id]));
        const grave = await done(tx.objectStore('tombstones').get([owner, `${name}:${record.id}`]));
        const updatedAt = nextStamp((previous && previous.updatedAt) || (grave && grave.deletedAt));
        store.put({ ...record, updatedAt, profileId: owner });
        tx.objectStore('tombstones').delete([owner, `${name}:${record.id}`]);
        await track(name, record.id, previous, updatedAt);
      }
      for (const [name, id] of remove) {
        const store = tx.objectStore(name);
        const previous = await done(store.get([owner, id]));
        if (previous) {
          const deletedAt = nextStamp(previous.updatedAt);
          store.delete([owner, id]);
          tx.objectStore('tombstones').put({ profileId: owner, id: `${name}:${id}`, deletedAt });
          await track(name, id, previous, deletedAt);
        }
      }
      blobs.forEach((b) => tx.objectStore('blobs').put(b));
      removeBlobs.filter(Boolean).forEach((id) => tx.objectStore('blobs').delete([owner, id]));
      await committed;
      await commitDone('local');
      // Avisa quem trata dos ficheiros na nuvem (§28): não espera por ele.
      if (blobs.length && !silencio) {
        try {
          repo.onBlobs?.(blobs.map((b) => b.id));
        } catch {
          // um envio que falha não estraga a gravação local
        }
      }
    },

    /**
     * Lê, funde e grava na mesma transação, para que uma escrita simultânea não se perca.
     * @param {(local: object, pending: Map<string, string>) => object} merge função síncrona
     * @param {{blobs?: object[], remote?: object, origin?: string}} [options]
     *   `remote`: snapshot com que se fundiu; passa a ser a base das alterações pendentes
     */
    async mergeWith(merge, { blobs = [], remote = null, origin = 'sync' } = {}) {
      const owner = profileId;
      const tx = db.transaction([...DATA_STORES, 'blobs'], 'readwrite');
      const committed = finished(tx);
      let result;
      let sent;
      try {
        const { snapshot: local, outbox } = await readAll(tx);
        result = merge(local, new Map(outbox.map((o) => [o.id, o.base])));
        [...COLLECTIONS, 'tombstones'].forEach((name) => {
          const store = tx.objectStore(name);
          const before = new Map(local[name].map((r) => [r.id, r]));
          result[name].forEach((record) => {
            const old = before.get(record.id);
            before.delete(record.id);
            if (old && canonical(old) === canonical(record)) return;
            store.put({ ...record, profileId: owner });
            if (!remote && name !== 'tombstones') {
              const at = record.updatedAt;
              const id = `${name}:${record.id}`;
              tx.objectStore('outbox').put({ profileId: owner, id, at, base: '' });
            }
          });
          before.forEach((_, id) => store.delete([owner, id]));
        });
        if (remote) {
          const stamps = new Map();
          COLLECTIONS.forEach((name) =>
            remote[name].forEach((r) => stamps.set(`${name}:${r.id}`, r.updatedAt)),
          );
          sent = outbox.map((o) => ({ ...o, base: stamps.get(o.id) || '' }));
          sent.forEach((o) => tx.objectStore('outbox').put(o));
        } else sent = outbox;
        blobs.forEach((b) => tx.objectStore('blobs').put({ ...b, profileId: owner }));
      } catch (error) {
        committed.catch(() => {});
        tx.abort();
        throw error;
      }
      await committed;
      await commitDone(origin);
      return { snapshot: result, sent };
    },

    /** Marca como enviadas as alterações que não voltaram a mudar entretanto. */
    async markSent(sent) {
      const owner = profileId;
      const tx = db.transaction('outbox', 'readwrite');
      const committed = finished(tx);
      const store = tx.objectStore('outbox');
      for (const entry of sent) {
        const current = await done(store.get([owner, entry.id]));
        if (current && current.at === entry.at) store.delete([owner, entry.id]);
        // Mudou durante o envio: continua pendente, mas a base já é a versão enviada.
        else if (current) store.put({ ...current, base: entry.at });
      }
      await committed;
      await commitDone('sync');
    },

    /** @returns {Promise<Blob|null>} */
    async blob(id) {
      if (!id) return null;
      const row = await done(db.transaction('blobs').objectStore('blobs').get([profileId, id]));
      return row ? new Blob([row.bytes], { type: row.type }) : null;
    },

    /** Corre sem avisar os envios automáticos (usado ao trazer ficheiros do servidor). */
    async silenciarBlobs(fn) {
      silencio += 1;
      try {
        return await fn();
      } finally {
        silencio -= 1;
      }
    },

    blobRecords: async () =>
      (await done(db.transaction('blobs').objectStore('blobs').getAll(ofProfile(profileId)))).map(
        strip,
      ),

    /** Definições deste dispositivo (não sincronizam nem entram nas cópias). */
    async device(id) {
      const row = await done(db.transaction('device').objectStore('device').get(id));
      return row ? row.value : null;
    },

    async setDevice(id, value) {
      const tx = db.transaction('device', 'readwrite');
      const committed = finished(tx);
      if (value == null) tx.objectStore('device').delete(id);
      else tx.objectStore('device').put({ id, value });
      await committed;
    },

    /** Cria um perfil com o seu conteúdo inicial, numa só transação. */
    async createAccount(account, snapshot, { blobs = [], device = {} } = {}) {
      const tx = db.transaction(['accounts', ...DATA_STORES, 'blobs', 'device'], 'readwrite');
      const committed = finished(tx);
      tx.objectStore('accounts').put(account);
      COLLECTIONS.forEach((name) =>
        snapshot[name].forEach((record) => {
          tx.objectStore(name).put({ ...record, profileId: account.id });
          tx.objectStore('outbox').put({
            profileId: account.id,
            id: `${name}:${record.id}`,
            at: record.updatedAt,
            base: '',
          });
        }),
      );
      blobs.forEach((b) => tx.objectStore('blobs').put({ ...b, profileId: account.id }));
      Object.entries(device).forEach(([id, value]) => {
        if (value != null) tx.objectStore('device').put({ id, value });
      });
      await committed;
    },
  };
  return repo;
}
