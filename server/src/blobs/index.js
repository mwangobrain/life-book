// Ficheiros dos utilizadores (§28): fotografias, áudios e vídeos cifrados no dispositivo
// de origem. O servidor guarda bytes que não sabe ler — nunca vê o conteúdo — e um índice
// com tamanho e resumo, para a quota e para saber o que falta em cada dispositivo.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { errors } from '../errors.js';
import { nowIso } from '../crypto.js';

/** Identificador de ficheiro: o mesmo formato dos ids do cliente. */
export const BLOB_ID = /^[A-Za-z0-9_-]{4,120}$/;

const caminhoDe = (config, userId, id) => path.join(config.blobsDir, String(userId), id);

/** Soma do que o utilizador já tem: o snapshot cifrado e os ficheiros. */
export function usoDoUtilizador(db, userId) {
  const blobs = db
    .prepare('SELECT COALESCE(SUM(bytes), 0) AS total, COUNT(*) AS quantos FROM blob_index WHERE user_id = ?')
    .get(userId);
  const snap = db
    .prepare('SELECT COALESCE(size, 0) AS total FROM sync_snapshots WHERE user_id = ?')
    .get(userId) || { total: 0 };
  return { bytes: (blobs.total || 0) + (snap.total || 0), ficheiros: blobs.quantos || 0 };
}

/** O limite do pacote, em bytes. `null` quer dizer «sem limite de pacote». */
export function limiteDoUtilizador(db, userId) {
  const user = db.prepare('SELECT quota_bytes FROM users WHERE id = ?').get(userId);
  return user && Number.isInteger(user.quota_bytes) ? user.quota_bytes : null;
}

/** Lista o que está no servidor para este utilizador. */
export function listarFicheiros(db, userId) {
  return db
    .prepare(
      'SELECT id, bytes, sha256, mime, atualizado_em FROM blob_index WHERE user_id = ? ORDER BY atualizado_em DESC',
    )
    .all(userId)
    .map((row) => ({
      id: row.id,
      bytes: row.bytes,
      sha256: row.sha256,
      mime: row.mime,
      updatedAt: row.atualizado_em,
    }));
}

/**
 * Guarda um ficheiro. Recusa se passar o limite do pacote (o ficheiro que substitui
 * não conta duas vezes).
 * @param {{db: object, config: object}} ctx
 */
export async function guardarFicheiro(ctx, userId, id, bytes) {
  const { db, config } = ctx;
  if (!bytes || !bytes.length) throw errors.validationError('O ficheiro está vazio.', { ficheiro: 'Sem bytes.' });
  if (bytes.length > config.blobMaxBytes) {
    throw errors.payloadTooLarge(
      `Cada ficheiro pode ter até ${Math.round(config.blobMaxBytes / (1024 * 1024))} MB.`,
    );
  }
  const anterior = db
    .prepare('SELECT bytes FROM blob_index WHERE user_id = ? AND id = ?')
    .get(userId, id);
  const limite = limiteDoUtilizador(db, userId);
  if (limite !== null) {
    const uso = usoDoUtilizador(db, userId);
    const depois = uso.bytes - (anterior ? anterior.bytes : 0) + bytes.length;
    if (depois > limite) throw errors.quotaExceeded(limite, depois);
  }

  const pasta = path.join(config.blobsDir, String(userId));
  await fsp.mkdir(pasta, { recursive: true });
  const destino = caminhoDe(config, userId, id);
  // Escreve ao lado e muda de nome: uma falha a meio não deixa um ficheiro meio escrito.
  const temporario = `${destino}.parcial`;
  await fsp.writeFile(temporario, bytes);
  await fsp.rename(temporario, destino);

  const sha = crypto.createHash('sha256').update(bytes).digest('hex');
  const agora = nowIso();
  db.prepare(
    `INSERT INTO blob_index (user_id, id, bytes, sha256, mime, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, 'application/octet-stream', ?, ?)
     ON CONFLICT (user_id, id) DO UPDATE SET
       bytes = excluded.bytes, sha256 = excluded.sha256, atualizado_em = excluded.atualizado_em`,
  ).run(userId, id, bytes.length, sha, agora, agora);
  return { id, bytes: bytes.length, sha256: sha, updatedAt: agora };
}

/** Lê um ficheiro do disco. `null` quando não existe. */
export async function lerFicheiro(ctx, userId, id) {
  const linha = ctx.db
    .prepare('SELECT 1 AS existe FROM blob_index WHERE user_id = ? AND id = ?')
    .get(userId, id);
  if (!linha) return null;
  try {
    return await fsp.readFile(caminhoDe(ctx.config, userId, id));
  } catch {
    return null;
  }
}

/** Apaga um ficheiro. Devolve `true` se havia alguma coisa. */
export async function apagarFicheiro(ctx, userId, id) {
  const info = ctx.db
    .prepare('DELETE FROM blob_index WHERE user_id = ? AND id = ?')
    .run(userId, id);
  try {
    await fsp.unlink(caminhoDe(ctx.config, userId, id));
  } catch {
    // já não estava lá
  }
  return info.changes > 0;
}

/** Garante que a pasta existe (arranque do servidor). */
export function prepararPasta(config) {
  fs.mkdirSync(config.blobsDir, { recursive: true });
}
