// Ilustração de uma memória (§20): o texto da memória é o prompt da imagem.
// O Gemini desenha e devolve a imagem; o servidor não guarda nem o texto nem a imagem.
import { ApiError, errors } from '../errors.js';
import { ProviderError, geminiImage } from '../vida/providers.js';

export const MAX_PROMPT = 2000;

/** Os estilos são frases fixas: o autor escolhe o tom, não o modelo. */
export const ESTILOS = Object.freeze({
  ilustracao: 'ilustração editorial desenhada à mão, com aguarela e lápis de cor',
  aguarela: 'aguarela suave e luminosa, com contornos leves',
  fotografia: 'fotografia analógica dos anos sessenta, luz natural e grão fino',
  tinta: 'desenho a tinta preta e branco, com hachuras',
});

/**
 * A instrução completa: o texto da memória manda, o estilo só tempera.
 * Regras fixas para a imagem servir num livro de memórias: sem texto escrito,
 * sem rostos reconhecíveis inventados, sem marcas.
 */
export function promptDeIlustracao({ texto, estilo }) {
  const tom = ESTILOS[estilo] || ESTILOS.ilustracao;
  return [
    'Ilustra a cena descrita em baixo, para entrar num livro de memórias de família.',
    `Estilo: ${tom}.`,
    'Regras: uma só cena; sem texto, letras, números nem legendas na imagem;',
    'sem rostos reconhecíveis de pessoas reais e sem logótipos;',
    'luz natural e calma; composição simples, com espaço para a imagem respirar.',
    '',
    'A cena, nas palavras de quem a viveu:',
    `"${String(texto).trim()}"`,
  ].join('\n');
}

function mapaDeErro(error) {
  if (error instanceof ProviderError) {
    if (error.kind === 'missing_key') return errors.illustrateUnavailable(['GEMINI_API_KEY']);
    if (error.kind === 'timeout') {
      return errors.providerTimeout('A imagem demorou demasiado a ser feita. Tenta outra vez.');
    }
    if (error.status === 429) {
      // Quota do modelo de imagens: não é passageiro nem culpa de quem pede.
      return new ApiError(
        503,
        'illustrate_quota',
        'O serviço de imagens está sem quota neste momento. A imagem não foi feita.',
        { status: 429 },
      );
    }
    return new ApiError(
      502,
      'provider_error',
      'Não foi possível fazer a imagem agora. Tenta outra vez.',
      // O estado HTTP do fornecedor fica no detalhe: sem ele, um modelo mal configurado
      // é indistinguível de uma falha passageira.
      { status: error.status || 0 },
    );
  }
  return error;
}

/**
 * @param {{config: object, providers?: {desenhar?: Function}}} options
 */
export function createIlustrarService({ config, providers = {} }) {
  const desenhar =
    providers.desenhar ||
    (({ prompt }) =>
      geminiImage({
        apiKey: config.geminiApiKey,
        model: config.geminiImageModel,
        prompt,
        timeoutMs: config.illustrateGeminiTimeoutMs,
      }));

  return {
    /** @param {{texto: string, estilo: string}} pedido */
    async ilustrar({ texto, estilo }) {
      const prompt = promptDeIlustracao({ texto, estilo });
      let imagem;
      try {
        imagem = await desenhar({ prompt });
      } catch (error) {
        throw mapaDeErro(error);
      }
      if (!imagem || !imagem.base64) {
        throw errors.providerError('Não foi possível fazer a imagem agora. Tenta outra vez.');
      }
      return { image: imagem.base64, mimeType: imagem.mimeType || 'image/png' };
    },
  };
}
