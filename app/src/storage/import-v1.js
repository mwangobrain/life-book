/**
 * Passagem única dos dados da v1 (localStorage + IndexedDB `livroVivoAudio`) para a base atual.
 * Pode ser interrompida em qualquer ponto: enquanto não terminar, os dados antigos não se tocam.
 */
import { convertV1, isV1State } from '../core/migrate-v1.js';
import { done } from './db.js';

const V1_KEY = 'livroVivo:v1';
const NOTES_KEY = 'livroVivo:estudioNotes';
const MACHINE_KEY = 'livroVivo:machineId';
/** Id fixo: repetir a migração escreve por cima do mesmo perfil, não cria outro. */
export const V1_PROFILE_ID = 'pf_v1';

const readJson = (key) => {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
};

/** Lê os áudios antigos sem criar a base, caso não exista. */
async function readV1Audio() {
  const db = await new Promise((resolve) => {
    const request = indexedDB.open('livroVivoAudio');
    request.onupgradeneeded = () => request.transaction.abort();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
  });
  if (!db) return [];
  try {
    if (!db.objectStoreNames.contains('audio')) return [];
    const rows = await done(db.transaction('audio').objectStore('audio').getAll());
    const out = [];
    for (const row of rows) {
      const blob = Object.values(row).find((v) => v instanceof Blob);
      if (blob) out.push({ id: row.id, type: blob.type, bytes: await blob.arrayBuffer() });
    }
    return out;
  } finally {
    db.close();
  }
}

/**
 * Migra se houver dados da v1 e ainda não tiverem sido migrados.
 * @returns {Promise<{migrated: boolean, skipped: number}>}
 */
export async function importV1(repo) {
  const state = readJson(V1_KEY);
  if (!isV1State(state)) return { migrated: false, skipped: 0 };
  const already = (await repo.accounts()).some((a) => a.id === V1_PROFILE_ID);
  if (!already) {
    const notes = readJson(NOTES_KEY);
    const blobs = await readV1Audio();
    const { snapshot, auth, legacyWill, skipped } = convertV1(state, notes);
    if (!snapshot.profile.length) throw new Error('O perfil da versão anterior não pôde ser lido.');
    // Cópia integral do original, gravada antes de tudo o resto.
    await repo.setDevice('backup-v1', { savedAt: new Date().toISOString(), state, notes, blobs });
    await repo.createAccount(
      { id: V1_PROFILE_ID, name: snapshot.profile[0].fullName, ...auth },
      snapshot,
      {
        blobs,
        device: {
          machineId: localStorage.getItem(MACHINE_KEY),
          [`legacyWill:${V1_PROFILE_ID}`]: legacyWill,
          'v1-skipped': skipped.length ? skipped.length : null,
        },
      },
    );
  }
  [V1_KEY, NOTES_KEY, MACHINE_KEY].forEach((key) => localStorage.removeItem(key));
  return { migrated: !already, skipped: (await repo.device('v1-skipped')) || 0 };
}

/** Depois de selado, o texto em claro da v1 não pode ficar em lado nenhum. */
export async function forgetLegacyWill(repo, profileId) {
  const backup = await repo.device('backup-v1');
  if (backup && backup.state.ethicalWill) {
    const state = { ...backup.state, ethicalWill: null };
    await repo.setDevice('backup-v1', { ...backup, state });
  }
  await repo.setDevice(`legacyWill:${profileId}`, null);
}
