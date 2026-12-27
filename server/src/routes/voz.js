// Voz para texto (§16) — a gravação ou o ficheiro do autor viram texto para «O que aconteceu».
import { errors } from '../errors.js';
import { requireUser } from './auth.js';
import { MIME_ACEITES } from '../voz/index.js';

/** Base64 sem espaços, sem o prefixo `data:` que o browser põe nos ficheiros. */
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** Bytes que o base64 representa (o padding não conta). */
function bytesDeBase64(texto) {
  const padding = (texto.match(/=+$/) || [''])[0].length;
  return Math.floor((texto.length * 3) / 4) - padding;
}

/**
 * POST /api/v1/transcribe — corpo `{ audio, mimeType }`, áudio em base64.
 * Responde `{ texto, caracteres, cortado }`. O áudio não é guardado em lado nenhum.
 */
export async function transcribe(ctx) {
  requireUser(ctx);
  const quotas = ctx.quotas();
  quotas.exigir('voz');
  quotas.verificar('vozMinutos');
  const corpo = ctx.body || {};

  const mimeType = String(corpo.mimeType || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (!MIME_ACEITES.includes(mimeType)) {
    throw errors.validationError('Formato de áudio não aceite.', {
      mimeType: `Formatos aceites: ${MIME_ACEITES.join(', ')}.`,
    });
  }

  const audio = String(corpo.audio || '')
    .replace(/^data:[^,]*,/, '')
    .replace(/\s+/g, '');
  if (!audio) {
    throw errors.validationError('Falta o áudio.', { audio: 'Envia o áudio em base64.' });
  }
  if (!BASE64.test(audio)) {
    throw errors.validationError('O áudio não está em base64.', { audio: 'Base64 inválido.' });
  }
  if (bytesDeBase64(audio) > ctx.config.transcribeMaxBytes) {
    const mb = Math.round(ctx.config.transcribeMaxBytes / (1024 * 1024));
    throw errors.payloadTooLarge(`O áudio pode ter até ${mb} MB. Manda um trecho mais curto.`);
  }

  const { texto, cortado } = await ctx.voz.transcrever({ audioBase64: audio, mimeType });
  // A quota é de minutos: conta-se o que o browser diz ter gravado; sem essa informação,
  // estima-se pelo tamanho (≈2 KB por segundo nos formatos aceites).
  const segundos = Number.isFinite(Number(corpo.duracaoSegundos))
    ? Math.max(1, Number(corpo.duracaoSegundos))
    : Math.max(1, Math.round(bytesDeBase64(audio) / 2000));
  const minutos = Math.max(1, Math.ceil(segundos / 60));
  for (let i = 0; i < minutos; i += 1) quotas.registar('vozMinutos');
  return { status: 200, body: { texto, caracteres: texto.length, cortado } };
}
