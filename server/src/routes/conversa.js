// Conversa segura (§17) — o histórico vai no pedido e não fica guardado no servidor.
import { errors } from '../errors.js';
import { requireUser } from './auth.js';
import { MAX_MENSAGENS, MAX_TEXTO, MAX_TOTAL, PAPEIS } from '../conversa/index.js';

const limpar = (v) => String(v == null ? '' : v).trim();

/**
 * POST /api/v1/conversa — corpo `{ mensagens: [{ papel, texto }] }`.
 * Responde `{ resposta }`. O servidor não grava as mensagens nem o que o Gemini diz.
 */
export async function conversar(ctx) {
  requireUser(ctx);
  const quotas = ctx.quotas();
  quotas.exigir('conversa');
  quotas.verificar('conversaMensagens');
  const corpo = ctx.body || {};
  const mensagens = corpo.mensagens;

  if (!Array.isArray(mensagens) || mensagens.length < 1) {
    throw errors.validationError('Falta a conversa.', { mensagens: 'Envia pelo menos uma mensagem.' });
  }
  if (mensagens.length > MAX_MENSAGENS) {
    throw errors.validationError(`A conversa pode ter até ${MAX_MENSAGENS} mensagens.`, {
      mensagens: `Corta as mais antigas ou começa uma conversa nova.`,
    });
  }

  const campos = {};
  let total = 0;
  const limpas = mensagens.map((m, i) => {
    const item = m && typeof m === 'object' ? m : {};
    const papel = limpar(item.papel);
    const texto = limpar(item.texto);
    if (!PAPEIS.includes(papel)) campos[`mensagens[${i}].papel`] = 'utilizador ou acompanhante.';
    if (!texto) campos[`mensagens[${i}].texto`] = 'Texto em falta.';
    else if (texto.length > MAX_TEXTO) {
      campos[`mensagens[${i}].texto`] = `Até ${MAX_TEXTO} caracteres.`;
    }
    total += texto.length;
    return { papel, texto };
  });
  if (Object.keys(campos).length) throw errors.validationError('Dados inválidos.', campos);
  if (total > MAX_TOTAL) {
    throw errors.validationError(`A conversa toda não pode passar de ${MAX_TOTAL} caracteres.`, {
      mensagens: 'Começa uma conversa nova e deixa esta guardada.',
    });
  }
  if (limpas[limpas.length - 1].papel !== 'utilizador') {
    throw errors.validationError('A última mensagem tem de ser de quem está a escrever.', {
      mensagens: 'A resposta do acompanhante entra depois do teu texto.',
    });
  }

  const { resposta } = await ctx.conversa.responder({ mensagens: limpas });
  quotas.registar('conversaMensagens');
  return { status: 200, body: { resposta } };
}
