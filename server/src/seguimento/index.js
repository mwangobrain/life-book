// Perguntas de seguimento (§21): depois de uma memória ditada ou escrita, a IA
// devolve duas ou três perguntas que ajudam a ir mais fundo no que já foi contado.
// Lê o texto que o autor escreveu, mas não o guarda: só devolve as perguntas.
import { errors } from '../errors.js';
import { ProviderError, geminiJson } from '../vida/providers.js';

/** Limites do contrato §21. */
export const MIN_TEXTO = 40;
export const MAX_TEXTO = 6000;
export const MAX_PERGUNTAS = 3;
export const MAX_PERGUNTA = 180;
/** O contexto enviado das memórias vizinhas não precisa de ser todo. */
const MAX_CONTEXTO = 400;

/**
 * A instrução. As regras que interessam: perguntar sobre o que já foi contado,
 * nunca inventar factos, uma pergunta de cada vez, e nada de clínica.
 */
const INSTRUCAO = [
  'És um entrevistador que ajuda uma pessoa a contar a vida dela por escrito.',
  'Recebes o que ela acabou de contar e devolves perguntas curtas que a ajudem a lembrar-se de mais.',
  '',
  'Regras:',
  '- Cada pergunta nasce do que ela contou: usa uma palavra, um nome, um lugar ou um detalhe que lá esteja.',
  '- Não repitas o que ela já disse nem peças o que já está contado. Pergunta o que falta: quem estava, o que se ouvia, o que sentiu no corpo, o que aconteceu depois, o que ficou por dizer.',
  '- Nada de perguntas genéricas («fala-me da tua infância») nem de duas perguntas na mesma frase.',
  '- Não inventes factos, nomes nem datas que não estejam no texto.',
  '- Não interpretas nem diagnosticas: nada de psicologia, rótulos ou conselhos. Só perguntas.',
  '- Português de Portugal, tratamento por «tu», no máximo 110 caracteres por pergunta.',
  '',
  'Responde só com JSON: {"perguntas": ["…", "…", "…"]} — duas ou três perguntas.',
].join('\n');

const limpar = (v) => String(v == null ? '' : v).trim();
const cortar = (texto, limite) => (texto.length > limite ? `${texto.slice(0, limite - 1)}…` : texto);

/** As perguntas que vieram do modelo, limpas e sem repetições. */
export function limparPerguntas(valor) {
  const lista = Array.isArray(valor) ? valor : [];
  const vistas = new Set();
  const saida = [];
  for (const item of lista) {
    const pergunta = cortar(limpar(item).replace(/\s+/g, ' '), MAX_PERGUNTA);
    if (!pergunta) continue;
    const chave = pergunta.toLowerCase().replace(/[?!.\s]+$/g, '');
    if (vistas.has(chave)) continue;
    vistas.add(chave);
    saida.push(pergunta);
    if (saida.length >= MAX_PERGUNTAS) break;
  }
  return saida;
}

export function montarPrompt({ texto, titulo = '', etapa = '', pergunta = '' }) {
  const partes = [INSTRUCAO, ''];
  if (limpar(titulo)) partes.push(`Título da memória: ${cortar(limpar(titulo), MAX_CONTEXTO)}`);
  if (limpar(etapa)) partes.push(`Etapa da vida: ${cortar(limpar(etapa), MAX_CONTEXTO)}`);
  if (limpar(pergunta)) {
    partes.push(`Pergunta que ela estava a responder: ${cortar(limpar(pergunta), MAX_CONTEXTO)}`);
  }
  partes.push('', 'O que ela contou:', '"""', texto, '"""');
  return partes.join('\n');
}

function mapaDeErro(error) {
  if (error instanceof ProviderError) {
    if (error.kind === 'timeout') {
      return errors.providerTimeout('As perguntas demoraram demasiado a chegar. Tenta outra vez.');
    }
    if (error.kind === 'missing_key') return errors.followUpUnavailable(['GEMINI_API_KEY']);
    return errors.providerError('Não consegui sugerir perguntas agora. Tenta outra vez.');
  }
  return error;
}

/**
 * @param {{config: object, providers?: {sugerir?: Function}}} options
 */
export function createSeguimentoService({ config, providers = {} }) {
  const pedir =
    providers.sugerir ||
    (({ prompt }) =>
      geminiJson({
        apiKey: config.geminiApiKey,
        model: config.geminiModel,
        prompt,
        timeoutMs: config.seguimentoGeminiTimeoutMs,
      }));

  return {
    /** @returns {Promise<{perguntas: string[]}>} */
    async sugerir({ texto, titulo, etapa, pergunta }) {
      const prompt = montarPrompt({ texto, titulo, etapa, pergunta });
      let bruto;
      try {
        bruto = await pedir({ prompt, texto, titulo: titulo || '', etapa: etapa || '' });
      } catch (error) {
        throw mapaDeErro(error);
      }
      const perguntas = limparPerguntas(
        bruto && typeof bruto === 'object' ? bruto.perguntas : bruto,
      );
      if (!perguntas.length) {
        throw errors.providerError('Não consegui sugerir perguntas agora. Tenta outra vez.');
      }
      return { perguntas };
    },
  };
}
