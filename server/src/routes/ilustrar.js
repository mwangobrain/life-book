// Ilustração de uma memória (§20): o texto da memória é o prompt e a imagem volta ao browser.
import { errors } from '../errors.js';
import { requireUser } from './auth.js';
import { ESTILOS, MAX_PROMPT } from '../ilustrar/index.js';

export async function gerar(ctx) {
  requireUser(ctx);
  const quotas = ctx.quotas();
  quotas.exigir('ilustracao');
  quotas.verificar('ilustracoes');
  const corpo = ctx.body || {};
  const texto = String(corpo.texto || '').trim();
  const estilo = String(corpo.estilo || 'ilustracao');
  if (texto.length < 12) {
    throw errors.validationError('Escreve a memória antes de pedir a imagem.', {
      texto: 'Texto demasiado curto para ilustrar.',
    });
  }
  if (texto.length > MAX_PROMPT) {
    throw errors.validationError(`O texto pode ter no máximo ${MAX_PROMPT} caracteres.`, {
      texto: `Acima de ${MAX_PROMPT} caracteres a imagem perde o fio.`,
    });
  }
  if (!ESTILOS[estilo]) {
    throw errors.validationError('Estilo desconhecido.', { estilo: 'Escolhe um estilo da lista.' });
  }
  const resultado = await ctx.ilustrar.ilustrar({ texto, estilo });
  quotas.registar('ilustracoes');
  return { status: 200, body: resultado };
}
