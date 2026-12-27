// Importar memórias já escritas ou gravadas (§24): ler o ficheiro, transcrever e dividir.
// Nada fica guardado no servidor — só voltam texto e propostas para o dispositivo.
import { errors } from '../errors.js';
import { requireUser } from './auth.js';
import { MAX_TEXTO, MIN_TEXTO, MIME_VIDEO } from '../import/index.js';
import { MIME_ACEITES } from '../voz/index.js';

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** Bytes que o base64 representa (o padding não conta). */
function bytesDeBase64(texto) {
  const padding = (texto.match(/=+$/) || [''])[0].length;
  return Math.floor((texto.length * 3) / 4) - padding;
}

function validarBase64(corpo, campo = 'ficheiro') {
  const base64 = String(corpo.base64 || corpo.audio || '')
    .replace(/^data:[^,]*,/, '')
    .replace(/\s+/g, '');
  if (!base64) {
    throw errors.validationError('Falta o ficheiro.', { [campo]: 'Envia o conteúdo em base64.' });
  }
  if (!BASE64.test(base64)) {
    throw errors.validationError('O ficheiro não está em base64.', { [campo]: 'Base64 inválido.' });
  }
  return base64;
}

/**
 * POST /api/v1/import/structure — `{ texto, origem? }` → `{ memorias, truncado }`.
 * Cada chamada gasta a quota `importacoes` do mês.
 */
export async function estruturar(ctx) {
  requireUser(ctx);
  const quotas = ctx.quotas();
  quotas.verificar('importacoes');
  const corpo = ctx.body || {};
  const texto = String(corpo.texto == null ? '' : corpo.texto)
    .replace(/\r\n?/g, '\n')
    .trim();
  if (texto.length < MIN_TEXTO) {
    throw errors.validationError(
      'Este texto é curto para dividir em memórias — escreve-o diretamente em Perguntas.',
      { texto: `É preciso pelo menos ${MIN_TEXTO} caracteres.` },
    );
  }
  const { memorias, truncado } = await ctx.importar.estruturar({
    texto,
    origem: String(corpo.origem || '').slice(0, 160),
  });
  quotas.registar('importacoes');
  return { status: 200, body: { memorias, truncado, limite: MAX_TEXTO } };
}

/**
 * POST /api/v1/import/extract — `{ base64, mimeType, nome }` (PDF, DOCX, TXT) → `{ texto }`.
 * Não gasta quota: extrair texto de um documento é barato.
 */
export async function extrair(ctx) {
  requireUser(ctx);
  const corpo = ctx.body || {};
  const base64 = validarBase64(corpo);
  if (bytesDeBase64(base64) > ctx.config.importMaxFileBytes) {
    throw errors.payloadTooLarge('O ficheiro pode ter até 12 MB. Divide-o em partes.');
  }
  const { texto, truncado, caracteres } = await ctx.importar.lerFicheiro({
    base64,
    mimeType: String(corpo.mimeType || '').slice(0, 120),
    nome: String(corpo.nome || '').slice(0, 200),
  });
  return { status: 200, body: { texto, truncado, caracteres } };
}

/**
 * POST /api/v1/import/transcribe — `{ base64, mimeType, duracaoSegundos? }` (áudio ou vídeo).
 * Gasta a mesma quota de voz das transcrições.
 */
export async function transcrever(ctx) {
  requireUser(ctx);
  const quotas = ctx.quotas();
  quotas.exigir('voz');
  quotas.verificar('vozMinutos');
  const corpo = ctx.body || {};
  const mimeType = String(corpo.mimeType || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  const aceites = [...MIME_ACEITES, ...MIME_VIDEO];
  if (!aceites.includes(mimeType)) {
    throw errors.validationError('Formato não aceite.', {
      mimeType: `Áudio: ${MIME_ACEITES.join(', ')}. Vídeo: ${MIME_VIDEO.join(', ')}.`,
    });
  }
  const base64 = validarBase64(corpo, 'base64');
  if (bytesDeBase64(base64) > ctx.config.importMaxFileBytes) {
    throw errors.payloadTooLarge('O ficheiro pode ter até 12 MB. Corta-o em trechos.');
  }
  const { texto } = await ctx.importar.transcrever({ base64, mimeType });
  const segundos = Number.isFinite(Number(corpo.duracaoSegundos))
    ? Math.max(1, Number(corpo.duracaoSegundos))
    : Math.max(1, Math.round(bytesDeBase64(base64) / 2000));
  const minutos = Math.max(1, Math.ceil(segundos / 60));
  for (let i = 0; i < minutos; i += 1) quotas.registar('vozMinutos');
  return { status: 200, body: { texto, caracteres: texto.length } };
}
