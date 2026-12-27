// Ficheiros cifrados dos utilizadores (§28). O servidor guarda bytes que não consegue ler
// e um índice com tamanho e resumo; a quota é a mesma do espaço de sincronização.
import { errors } from '../errors.js';
import { requireUser } from './auth.js';
import {
  BLOB_ID,
  apagarFicheiro,
  guardarFicheiro,
  lerFicheiro,
  limiteDoUtilizador,
  listarFicheiros,
  usoDoUtilizador,
} from '../blobs/index.js';

/** GET /api/v1/blobs — o que está no servidor e quanto espaço ocupa. */
export function listar(ctx) {
  const user = requireUser(ctx);
  const uso = usoDoUtilizador(ctx.db, user.id);
  return {
    status: 200,
    body: {
      blobs: listarFicheiros(ctx.db, user.id),
      total: uso.bytes,
      ficheiros: uso.ficheiros,
      limite: limiteDoUtilizador(ctx.db, user.id),
    },
  };
}

/** PUT /api/v1/blobs/:id — o corpo são os bytes (já cifrados no dispositivo). */
export async function enviar(ctx) {
  const user = requireUser(ctx);
  const id = String(ctx.params.id || '');
  if (!BLOB_ID.test(id)) {
    throw errors.validationError('Identificador de ficheiro inválido.', { id: 'Letras, números, - e _.' });
  }
  const guardado = await guardarFicheiro(ctx, user.id, id, ctx.bytes);
  return { status: 200, body: { blob: guardado } };
}

/** GET /api/v1/blobs/:id — os bytes, para outro dispositivo os poder ler. */
export async function baixar(ctx) {
  const user = requireUser(ctx);
  const id = String(ctx.params.id || '');
  if (!BLOB_ID.test(id)) throw errors.notFound();
  const bytes = await lerFicheiro(ctx, user.id, id);
  if (!bytes) throw errors.notFound('Este ficheiro não está no servidor.');
  return {
    status: 200,
    file: { data: bytes, contentType: 'application/octet-stream', filename: id },
  };
}

/** DELETE /api/v1/blobs/:id */
export async function apagar(ctx) {
  const user = requireUser(ctx);
  const id = String(ctx.params.id || '');
  if (!BLOB_ID.test(id)) throw errors.notFound();
  const havia = await apagarFicheiro(ctx, user.id, id);
  if (!havia) throw errors.notFound('Este ficheiro não está no servidor.');
  return { status: 204 };
}
