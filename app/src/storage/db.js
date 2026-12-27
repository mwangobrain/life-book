/** Abertura da base IndexedDB `livroVivo` e respetivas migrações de estrutura. */
import { COLLECTIONS } from '../core/schema.js';

export const DB_NAME = 'livroVivo';

/**
 * Uma entrada por versão. Para mudar a estrutura, acrescenta-se uma no fim;
 * as anteriores nunca se alteram.
 * @type {((db: IDBDatabase, tx: IDBTransaction) => void)[]}
 */
const MIGRATIONS = [
  function v1(db) {
    // Dados de autenticação local, um por perfil. Nunca saem do dispositivo.
    db.createObjectStore('accounts', { keyPath: 'id' });
    // Todos os registos pertencem a um perfil: a chave é [profileId, id].
    COLLECTIONS.forEach((name) => db.createObjectStore(name, { keyPath: ['profileId', 'id'] }));
    db.createObjectStore('tombstones', { keyPath: ['profileId', 'id'] });
    db.createObjectStore('outbox', { keyPath: ['profileId', 'id'] });
    db.createObjectStore('blobs', { keyPath: ['profileId', 'id'] });
    // Definições deste dispositivo: identificador, licença, ligação ao servidor.
    db.createObjectStore('device', { keyPath: 'id' });
  },

  // v2 — Vida Digital: pesquisas e achados guardados por perfil.
  // Numa base nova a v1 já criou estas stores (vêm de COLLECTIONS); aqui só faltam nas antigas.
  function v2(db) {
    ['vidaSearches', 'vidaFindings'].forEach((name) => {
      if (!db.objectStoreNames.contains(name)) {
        db.createObjectStore(name, { keyPath: ['profileId', 'id'] });
      }
    });
  },
  // v3 — Conversa segura: um envelope por conversa, por perfil.
  function v3(db) {
    if (!db.objectStoreNames.contains('conversas')) {
      db.createObjectStore('conversas', { keyPath: ['profileId', 'id'] });
    }
  },
  // v4 — Importação: as memórias que esperam revisão do autor (§24).
  function v4(db) {
    if (!db.objectStoreNames.contains('rascunhos')) {
      db.createObjectStore('rascunhos', { keyPath: ['profileId', 'id'] });
    }
  },
  // v5 — Video-memórias: a galeria de vídeos por capas (§26).
  function v5(db) {
    if (!db.objectStoreNames.contains('videos')) {
      db.createObjectStore('videos', { keyPath: ['profileId', 'id'] });
    }
  },
];

/** @template T @param {IDBRequest<T>} request @returns {Promise<T>} */
export function done(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** Resolve quando a transação ficou mesmo gravada. */
export function finished(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error || new Error('A gravação foi interrompida.'));
  });
}

/** Chaves de um perfil: [id] … [id, []] abrange todos os segundos elementos. */
export const ofProfile = (profileId) => IDBKeyRange.bound([profileId], [profileId, []]);

/** @returns {Promise<IDBDatabase>} */
export function openDb(name = DB_NAME) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, MIGRATIONS.length);
    request.onupgradeneeded = (event) => {
      MIGRATIONS.slice(event.oldVersion).forEach((step) =>
        step(request.result, request.transaction),
      );
    };
    request.onsuccess = () => {
      // Outra janela com versão mais recente precisa que esta liberte a base.
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () =>
      reject(new Error('Fecha as outras janelas do Livro Vivo para concluir a atualização.'));
  });
}
