// Perguntas de seguimento (§21) — lê o que o autor acabou de contar e devolve perguntas.
// O texto não fica guardado: o que sobra é a lista de perguntas que o browser mostra.
import { errors } from '../errors.js';
import { requireUser } from './auth.js';
import { MAX_TEXTO, MIN_TEXTO } from '../seguimento/index.js';

const limpar = (v) => String(v == null ? '' : v).trim();

/**
 * POST /api/v1/follow-ups — corpo `{ texto, titulo?, etapa?, pergunta? }`.
 * Responde `{ perguntas: string[] }`.
 */
export async function sugerir(ctx) {
  requireUser(ctx);
  const quotas = ctx.quotas();
  quotas.verificar('seguimentos');
  const corpo = ctx.body || {};
  const texto = limpar(corpo.texto);
  if (texto.length < MIN_TEXTO) {
    throw errors.validationError('Conta um pouco mais antes de pedir perguntas.', {
      texto: `Escreve ou dita pelo menos ${MIN_TEXTO} caracteres.`,
    });
  }
  if (texto.length > MAX_TEXTO) {
    throw errors.validationError(`O texto pode ter até ${MAX_TEXTO} caracteres.`, {
      texto: 'Guarda a memória e pede perguntas sobre uma parte de cada vez.',
    });
  }
  const { perguntas } = await ctx.seguimento.sugerir({
    texto,
    titulo: limpar(corpo.titulo).slice(0, 160),
    etapa: limpar(corpo.etapa).slice(0, 60),
    pergunta: limpar(corpo.pergunta).slice(0, 300),
  });
  quotas.registar('seguimentos');
  return { status: 200, body: { perguntas } };
}
