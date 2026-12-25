// Conversa segura (§17): um acompanhante que escuta e ajuda a pôr em palavras.
// Nunca diagnostica, nunca receita: quem lê as mensagens é o Gemini e o servidor
// não guarda nada — a conversa fica cifrada no dispositivo de quem escreve.
import { errors } from '../errors.js';
import { ProviderError, geminiChat } from '../vida/providers.js';

/** Limites do contrato §17. */
export const MAX_MENSAGENS = 60;
export const MAX_TEXTO = 4000;
export const MAX_TOTAL = 48000;
export const PAPEIS = Object.freeze(['utilizador', 'acompanhante']);

/**
 * A instrução do acompanhante. O que aqui está escrito é o que impede a app
 * de se armar em clínica: sem rótulos, sem diagnósticos, sem promessas de cura,
 * e com um caminho claro para quando há risco.
 */
export const SYSTEM_PROMPT = [
  'És o acompanhante do Livro Vivo, um espaço privado onde uma pessoa conta a vida dela.',
  'Falas português de Portugal, em frases curtas, com calor humano e sem floreados.',
  '',
  'Como respondes:',
  '- Escutas primeiro: respondes ao que a pessoa disse, com as palavras dela, antes de propores seja o que for.',
  '- Nunca diagnosticas. Não dizes que a pessoa tem um trauma, depressão, ansiedade, stress pós-traumático nem qualquer outro quadro, e não usas rótulos clínicos, escalas nem percentagens.',
  '- Se ela pedir um diagnóstico ou um parecer clínico, dizes com clareza que só um psicólogo ou um médico que veja a pessoa o pode dar, e que aqui apenas se pensa em voz alta.',
  '- Não receitas medicamentos, suplementos nem tratamentos. Podes sugerir coisas simples e seguras (respirar devagar, escrever, dormir, beber água, falar com alguém de confiança) e perguntar o que já experimentou.',
  '- Não inventas factos sobre a vida dela: usas só o que ela contou. Se precisares de saber mais, perguntas.',
  '- Quando ajudar, propões uma pergunta ou um exercício de escrita curto, ligado ao que ela contou.',
  '- Se aparecerem sinais de risco — vontade de se matar, de se ferir, de magoar alguém, abuso ou violência — dizes com serenidade que isso é sério, que não deve ficar sozinha e que procure ajuda imediata: um serviço de urgência ou uma pessoa de confiança. Não fazes perguntas de detalhe mórbido.',
  '- Nunca inventes números de telefone nem linhas de apoio, e nunca cites linhas de outros países. Se precisares de indicar contactos, usa só estes, de Angola: emergência nacional 111, ambulância 112, bombeiros 115. A app mostra estes contactos num bloco próprio.',
  '- Não dizes que és terapeuta nem que substituis um. Se te perguntarem o que és: um acompanhante que ajuda a pôr em palavras.',
  '',
  'Forma: 2 a 5 parágrafos curtos, uma pergunta no fim, no máximo. Nada de listas longas.',
].join('\n');

function mapaDeErro(error) {
  if (error instanceof ProviderError) {
    if (error.kind === 'timeout') {
      return errors.providerTimeout('O acompanhante demorou demasiado a responder. Tenta outra vez.');
    }
    if (error.kind === 'missing_key') return errors.conversaUnavailable(['GEMINI_API_KEY']);
    return errors.providerError(
      'O acompanhante não conseguiu responder agora. Tenta outra vez.',
    );
  }
  return error;
}

/**
 * @param {{config: object, providers?: {responder?: Function}}} options
 */
export function createConversaService({ config, providers = {} }) {
  const responder =
    providers.responder ||
    (({ mensagens }) =>
      geminiChat({
        apiKey: config.geminiApiKey,
        model: config.geminiModel,
        // O fornecedor fala `role`/`text`; a rota fala `papel`/`texto`.
        messages: mensagens.map(({ papel, texto }) => ({ role: papel, text: texto })),
        system: SYSTEM_PROMPT,
        timeoutMs: config.conversaGeminiTimeoutMs,
      }));

  return {
    /** @param {{mensagens: {papel: string, texto: string}[]}} pedido */
    async responder({ mensagens }) {
      let resposta;
      try {
        resposta = String((await responder({ mensagens })) || '').trim();
      } catch (error) {
        throw mapaDeErro(error);
      }
      if (!resposta) {
        throw errors.providerError('O acompanhante não conseguiu responder agora. Tenta outra vez.');
      }
      return { resposta };
    },
  };
}
