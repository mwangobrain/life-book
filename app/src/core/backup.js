/** Formato do ficheiro de cópia de segurança (.livrovivo.json). */
import {
  sealText,
  openText,
  toBase64,
  fromBase64,
  sha256Hex,
  WrongPasswordError,
} from './crypto.js';
import { SCHEMA_VERSION, COLLECTIONS, cleanSnapshot } from './schema.js';
import { canonicalSnapshot } from './merge.js';
import { isV1State, convertV1 } from './migrate-v1.js';

const FORMAT = 'livro-vivo-backup';
const AAD = 'livro-vivo/backup/1';

export { WrongPasswordError };

/** @typedef {{id: string, type: string, bytes: ArrayBuffer}} BlobRecord */

/**
 * Gera o texto do ficheiro. Com palavra-passe, todo o conteúdo fica cifrado.
 * @param {object} snapshot
 * @param {BlobRecord[]} blobs
 */
export async function createBackup(snapshot, blobs, password = '', now = new Date()) {
  const files = [];
  for (const b of blobs) {
    files.push({
      id: b.id,
      type: b.type,
      sha256: await sha256Hex(b.bytes),
      data: toBase64(new Uint8Array(b.bytes)),
    });
  }
  // Os tombstones viajam dentro de `data`: a soma de controlo cobre-os, por isso
  // se ficassem de fora a cópia nunca verificava (falhava ao restaurar).
  const data = {
    ...Object.fromEntries(COLLECTIONS.map((c) => [c, snapshot[c]])),
    tombstones: snapshot.tombstones || [],
  };
  const body = {
    data,
    blobs: files,
    checksum: await sha256Hex(new TextEncoder().encode(canonicalSnapshot(snapshot))),
  };
  const head = { format: FORMAT, schemaVersion: SCHEMA_VERSION, exportedAt: now.toISOString() };
  return JSON.stringify(
    password
      ? { ...head, encrypted: await sealText(JSON.stringify(body), password, AAD) }
      : { ...head, ...body },
  );
}

/** O ficheiro está protegido por palavra-passe? */
export function isEncryptedBackup(text) {
  try {
    return Boolean(JSON.parse(text).encrypted);
  } catch {
    return false;
  }
}

/**
 * Lê e valida por completo um ficheiro, sem escrever nada.
 * Aceita também um estado `livroVivo:v1` exportado da versão anterior.
 * @returns {Promise<{snapshot: object, blobs: BlobRecord[], legacyWill: object|null}>}
 */
export async function readBackup(text, password = '') {
  let file;
  try {
    file = JSON.parse(text);
  } catch {
    throw new Error('O ficheiro está corrompido ou não é uma cópia do Livro Vivo.');
  }
  if (isV1State(file)) {
    const { snapshot, legacyWill } = convertV1(file);
    return { snapshot, blobs: [], legacyWill };
  }
  if (!file || file.format !== FORMAT)
    throw new Error('Este ficheiro não é uma cópia do Livro Vivo.');
  const body = file.encrypted ? JSON.parse(await openText(file.encrypted, password, AAD)) : file;
  const snapshot = cleanSnapshot({ ...body.data, schemaVersion: file.schemaVersion });
  if (
    typeof body.checksum !== 'string' ||
    body.checksum !== (await sha256Hex(new TextEncoder().encode(canonicalSnapshot(snapshot))))
  ) {
    throw new Error('A cópia está corrompida: o conteúdo não corresponde à soma de controlo.');
  }
  const blobs = [];
  for (const b of body.blobs || []) {
    const bytes = fromBase64(String(b.data));
    if ((await sha256Hex(bytes)) !== b.sha256) {
      throw new Error('A cópia está corrompida: um dos ficheiros de áudio ou imagem foi alterado.');
    }
    blobs.push({ id: String(b.id), type: String(b.type), bytes: bytes.buffer });
  }
  return { snapshot, blobs, legacyWill: null };
}
