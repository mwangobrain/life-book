// Voz para texto (§16): uma gravação ou um ficheiro de áudio viram texto para a memória.
// O áudio não é guardado: passa pelo Gemini e o que volta é só o texto, para o autor rever.
import { errors } from '../errors.js';
import { ProviderError, geminiTranscribe } from '../vida/providers.js';

/** Formatos que o cliente grava (MediaRecorder) e que os telefones costumam enviar. */
export const MIME_ACEITES = Object.freeze([
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/aac',
  'audio/aiff',
  'audio/flac',
]);

/**
 * Instrução de transcrição. Pede o que foi dito sem acrescentar nada — a memória é
 * do autor e a voz dele deve chegar ao papel como ele a contou.
 */
export const PROMPT_TRANSCRICAO = [
  'Transcreve esta gravação, palavra por palavra, para português.',
  'Escreve apenas o que é dito: sem introdução, comentários, títulos, marcas de tempo nem nomes de quem fala.',
  'Mantém a ordem das ideias e abre um parágrafo novo quando muda de assunto.',
  'Corrige só pontuação, maiúsculas e palavras repetidas por engano; não melhores nem resumas o que foi dito.',
  'Se não houver fala que se perceba, responde apenas com uma linha vazia.',
].join(' ');

function mapaDeErro(error) {
  if (error instanceof ProviderError) {
    if (error.kind === 'timeout') return errors.providerTimeout('A transcrição demorou demasiado. Tenta com um trecho mais curto.');
    if (error.kind === 'missing_key') return errors.transcribeUnavailable(['GEMINI_API_KEY']);
    return errors.providerError('Não consegui transcrever este áudio. Tenta outra vez.');
  }
  return error;
}

/**
 * Serviço de transcrição. Não toca na base de dados nem guarda áudio.
 * @param {{config: object, providers?: {transcribe?: Function}}} options
 */
export function createTranscribeService({ config, providers = {} }) {
  const transcrever =
    providers.transcribe ||
    (({ audioBase64, mimeType }) =>
      geminiTranscribe({
        apiKey: config.geminiApiKey,
        model: config.geminiModel,
        audioBase64,
        mimeType,
        prompt: PROMPT_TRANSCRICAO,
        timeoutMs: config.transcribeGeminiTimeoutMs,
      }));

  return {
    /**
     * @param {{audioBase64: string, mimeType: string}} pedido
     * @returns {Promise<{texto: string, cortado: boolean}>}
     */
    async transcrever({ audioBase64, mimeType }) {
      let texto;
      try {
        texto = String((await transcrever({ audioBase64, mimeType })) || '').trim();
      } catch (error) {
        throw mapaDeErro(error);
      }
      if (!texto) throw errors.voiceEmpty();
      const limite = config.transcribeMaxChars;
      const cortado = texto.length > limite;
      return { texto: cortado ? texto.slice(0, limite) : texto, cortado };
    },
  };
}
