// Importação de memórias já escritas ou gravadas (§24).
//
// Quem já tem a vida contada num caderno, num documento ou em gravações não devia
// ter de a escrever outra vez. O servidor lê o ficheiro (PDF, DOCX, TXT), transcreve
// áudio ou vídeo e divide o texto em memórias — e não guarda nada: o que volta é
// texto e propostas, que ficam em rascunho no dispositivo de quem importou.
import { errors } from '../errors.js';
import { ProviderError, geminiJson, geminiTranscribe } from '../vida/providers.js';
import { extractDocumentText } from '../vida/documents.js';
import { PROMPT_TRANSCRICAO } from '../voz/index.js';

/** Limites do contrato §24. */
export const MAX_TEXTO = 12000;
export const MIN_TEXTO = 200;
export const MAX_MEMORIAS = 12;
export const MAX_TITULO = 120;
export const MAX_NARRATIVA = 6000;
export const MAX_FICHEIRO_BYTES = 12 * 1024 * 1024;
export const MAX_DOCUMENTO_CHARS = 400000;

/** Vídeo também entra: o Gemini lê a fala do ficheiro, não descreve as imagens. */
export const MIME_VIDEO = Object.freeze([
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-m4v',
  'video/mpeg',
]);

export const ETAPAS = Object.freeze(['infantil', 'adolescente', 'juventude', 'adulto', 'maturidade']);
export const EMOCOES = Object.freeze([
  'alegria',
  'amor',
  'orgulho',
  'gratidao',
  'esperanca',
  'serenidade',
  'saudade',
  'tristeza',
  'medo',
  'raiva',
  'vergonha',
  'coragem',
]);

const limpar = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
const cortar = (texto, limite) => (texto.length > limite ? `${texto.slice(0, limite - 1)}…` : texto);

/** A instrução da divisão em memórias. O texto é do autor: não se inventa nem se embeleza. */
export const INSTRUCAO = [
  'Recebes o texto de um documento, de uma gravação ou de um caderno onde uma pessoa contou a vida dela.',
  'A tua tarefa é dividi-lo em memórias separadas, como se cada uma fosse uma página do livro dela.',
  '',
  'Regras:',
  '- Cada memória é um acontecimento ou um tema com princípio e fim. Não juntes coisas diferentes só porque estão seguidas.',
  '- Usa as palavras do autor. Podes arrumar a ordem, tirar repetições e corrigir pontuação; não inventes cenas, diálogos, nomes nem datas.',
  '- Se o texto já tiver títulos de capítulo, respeita-os um por memória.',
  '- A etapa da vida deduz-se só pelo que o texto diz (idade, escola, casamento, filhos, trabalho). Na dúvida, escolhe a que o texto sugere e explica na nota.',
  '- Datas: só as que estão no texto, mesmo que só o ano. Sem data, deixa `ano` vazio e diz na nota que falta.',
  '- Emoções: escolhe só as que o texto deixa claras, entre as permitidas.',
  '- Ignora índice, agradecimentos, páginas em branco e texto de outra pessoa que não seja a vida dele.',
  `- Devolve no máximo ${MAX_MEMORIAS} memórias. Se o texto der para mais, divide as restantes em pedaços e não as juntes à força.`,
  '',
  'Responde só com JSON, exactamente com esta forma:',
  '{"memorias":[{"titulo":"…","etapa":"infantil|adolescente|juventude|adulto|maturidade","narrativa":"…","ano":"1962","mes":"","dia":"","pessoas":["…"],"lugar":"…","bens":["…"],"emocoes":["saudade"],"nota":"o que ficou incerto, ou vazio"}]}',
].join('\n');

function mapaDeErro(error) {
  if (error instanceof ProviderError) {
    if (error.kind === 'timeout') return errors.providerTimeout('A leitura demorou demasiado. Tenta com um trecho mais curto.');
    if (error.kind === 'missing_key') return errors.importUnavailable(['GEMINI_API_KEY']);
    if (error.kind === 'invalid') {
      return errors.providerError('Não consegui ler este ficheiro. Podes copiar o texto e colá-lo à mão.');
    }
    return errors.providerError('Não consegui tratar este conteúdo agora. Tenta outra vez.');
  }
  return error;
}

/** Uma memória proposta, já limpa e dentro dos limites. */
export function limparMemoria(item, indice) {
  if (!item || typeof item !== 'object') return null;
  const narrativa = String(item.narrativa == null ? '' : item.narrativa)
    .replace(/\r\n?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (narrativa.length < 20) return null;
  const titulo = cortar(limpar(item.titulo) || `Memória ${indice + 1}`, MAX_TITULO);
  const etapa = ETAPAS.includes(item.etapa) ? item.etapa : 'adulto';
  const ano = String(item.ano == null ? '' : item.ano).match(/^1[89]\d{2}|20\d{2}$/)?.[0] || '';
  const mes = aoMes(item.mes);
  const dia = aoDia(item.dia, mes);
  const lista = (valor) =>
    (Array.isArray(valor) ? valor : [])
      .map((v) => limpar(v))
      .filter(Boolean)
      .slice(0, 12);
  return {
    titulo,
    etapa,
    narrativa: cortar(narrativa, MAX_NARRATIVA),
    ano,
    mes: ano ? mes : '',
    dia: ano && mes ? dia : '',
    pessoas: lista(item.pessoas).join(', ').slice(0, 500),
    lugar: cortar(lista(item.lugar ? [item.lugar] : []).join(', '), 200),
    bens: lista(item.bens).join(', ').slice(0, 500),
    emocoes: (Array.isArray(item.emocoes) ? item.emocoes : []).filter((e) => EMOCOES.includes(e)),
    nota: cortar(limpar(item.nota), 240),
  };
}

const aoMes = (valor) => {
  const n = Number.parseInt(valor, 10);
  return Number.isInteger(n) && n >= 1 && n <= 12 ? String(n).padStart(2, '0') : '';
};
const aoDia = (valor, mes) => {
  if (!mes) return '';
  const n = Number.parseInt(valor, 10);
  return Number.isInteger(n) && n >= 1 && n <= 31 ? String(n).padStart(2, '0') : '';
};

/** Tira repetições óbvias (o mesmo título e a mesma narrativa) da lista proposta. */
export function semRepeticoes(memorias) {
  const vistos = new Set();
  return memorias.filter((m) => {
    const chave = `${m.titulo.toLowerCase()}|${m.narrativa.slice(0, 80).toLowerCase()}`;
    if (vistos.has(chave)) return false;
    vistos.add(chave);
    return true;
  });
}

/**
 * @param {{config: object, providers?: {estruturar?: Function, transcrever?: Function, lerDocumento?: Function}}} options
 */
export function createImportService({ config, providers = {} }) {
  const estruturarTexto =
    providers.estruturar ||
    (({ prompt }) =>
      geminiJson({
        apiKey: config.geminiApiKey,
        model: config.geminiModel,
        prompt,
        timeoutMs: config.importGeminiTimeoutMs,
      }));
  const transcreverMedia =
    providers.transcrever ||
    (({ audioBase64, mimeType }) =>
      geminiTranscribe({
        apiKey: config.geminiApiKey,
        model: config.geminiModel,
        audioBase64,
        mimeType,
        prompt: PROMPT_TRANSCRICAO,
        timeoutMs: config.transcribeGeminiTimeoutMs,
      }));
  const lerDocumento = providers.lerDocumento || extractDocumentText;

  return {
    /**
     * Divide um texto em memórias propostas para revisão.
     * @param {{texto: string, origem?: string}} pedido
     * @returns {Promise<{memorias: object[], truncado: boolean}>}
     */
    async estruturar({ texto, origem = '' }) {
      if (!providers.estruturar && !config.geminiApiKey) {
        throw errors.importUnavailable(['GEMINI_API_KEY']);
      }
      const pedaco = String(texto || '').slice(0, MAX_TEXTO);
      const prompt = [INSTRUCAO, '', origem ? `Origem: ${cortar(origem, 120)}` : '', 'Texto:', '"""', pedaco, '"""'].join('\n');
      let bruto;
      try {
        bruto = await estruturarTexto({ prompt, texto: pedaco });
      } catch (error) {
        throw mapaDeErro(error);
      }
      const lista = Array.isArray(bruto && bruto.memorias) ? bruto.memorias : [];
      const limpas = semRepeticoes(
        lista.map((item, i) => limparMemoria(item, i)).filter(Boolean).slice(0, MAX_MEMORIAS),
      );
      if (!limpas.length) {
        throw errors.providerError(
          'Não encontrei memórias neste texto. Podes escrevê-las à mão em Perguntas.',
        );
      }
      return { memorias: limpas, truncado: String(texto || '').length > MAX_TEXTO };
    },

    /** Texto de um PDF, DOCX ou TXT enviado em base64. */
    async lerFicheiro({ base64, mimeType, nome }) {
      let texto;
      try {
        texto = await lerDocumento({
          buffer: Buffer.from(base64, 'base64'),
          mime: mimeType,
          nome,
        });
      } catch (error) {
        throw mapaDeErro(error);
      }
      if (!texto || !String(texto).trim()) {
        throw errors.validationError('Este ficheiro não tem texto que se leia.', {
          ficheiro: 'Um PDF digitalizado só com imagem precisa de ser transcrito à mão.',
        });
      }
      const limpo = String(texto).trim();
      return {
        texto: limpo.slice(0, MAX_DOCUMENTO_CHARS),
        truncado: limpo.length > MAX_DOCUMENTO_CHARS,
        caracteres: limpo.length,
      };
    },

    /** Fala de um áudio ou de um vídeo, em base64. */
    async transcrever({ base64, mimeType }) {
      let texto;
      try {
        texto = await transcreverMedia({ audioBase64: base64, mimeType });
      } catch (error) {
        if (error instanceof ProviderError && error.kind === 'missing_key') {
          throw errors.transcribeUnavailable(['GEMINI_API_KEY']);
        }
        throw mapaDeErro(error);
      }
      const limpo = String(texto || '').trim();
      if (!limpo) throw errors.voiceEmpty('Não percebi fala nesta gravação.');
      return { texto: limpo.slice(0, config.transcribeMaxChars) };
    },
  };
}
