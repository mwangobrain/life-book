// Fontes próprias da Vida Digital: extração do texto e proposta de narrativa.
// O serviço não toca na base de dados: devolve o texto e a proposta, e quem grava é a rota.
import { errors } from '../errors.js';
import { ProviderError, geminiJson, tavilyExtract } from './providers.js';
import { extractDocumentText } from './documents.js';
import { domainOf, safeUrl } from './index.js';

export const TIPOS_FONTE = Object.freeze(['perfil', 'artigo', 'documento', 'texto']);
export const ESTADOS_FONTE = Object.freeze(['proposta', 'aprovada', 'rejeitada']);
export const ETAPAS = Object.freeze([
  'infantil',
  'adolescente',
  'juventude',
  'adulto',
  'maturidade',
]);

/** Abaixo disto a página não trouxe texto a sério (provável muro de início de sessão). */
const MIN_PAGE_TEXT = 200;

function trim(value, max = 200) {
  const clean = String(value == null ? '' : value)
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return cut.slice(0, space > max / 2 ? space : max).trim();
}

function cleanFactList(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const out = [];
  value.forEach((item) => {
    if (item == null) return;
    const text = trim(typeof item === 'string' ? item : String(item), 160);
    const key = text.toLowerCase();
    if (!text || seen.has(key)) return;
    seen.add(key);
    out.push(text);
  });
  return out.slice(0, 20);
}

/** Factos propostos pelo Gemini: listas de texto curtas, sem duplicados. */
export function cleanFacts(raw) {
  const factos = raw && typeof raw === 'object' ? raw : {};
  return {
    datas: cleanFactList(factos.datas),
    pessoas: cleanFactList(factos.pessoas),
    lugares: cleanFactList(factos.lugares),
    temas: cleanFactList(factos.temas),
  };
}

/** Proposta do Gemini normalizada; sem narrativa não há proposta. */
export function cleanProposal(raw, fallbackTitle = '') {
  const testemunho = raw && typeof raw === 'object' ? raw : {};
  const narrativa = String(testemunho.narrativa == null ? '' : testemunho.narrativa).trim();
  if (narrativa.length < 40) {
    throw new ProviderError('invalid', 0, 'O Gemini não devolveu uma narrativa utilizável.');
  }
  return {
    titulo: trim(testemunho.titulo, 200) || trim(fallbackTitle, 200) || 'Fonte sem título',
    narrativa: narrativa.slice(0, 20000),
    etapa: ETAPAS.includes(testemunho.etapa) ? testemunho.etapa : 'adulto',
    factos: cleanFacts(testemunho.factos),
  };
}

function proposalPrompt({ tipo, titulo, url, nome, texto, limite }) {
  return [
    'És o assistente de narrativa do módulo Vida Digital de um livro de memórias pessoal.',
    `A pessoa acrescentou uma fonte própria do tipo "${tipo}"${url ? ` (${url})` : nome ? ` (${nome})` : ''}.`,
    'A partir APENAS do texto que vem no fim, escreve uma proposta de memória em português de Portugal.',
    'Regras:',
    '- narrativa: 4 a 8 frases, na primeira pessoa do singular, como o autor a contaria; nada de factos que o texto não sustente; sem opiniões nem elogios inventados;',
    '- título: curto (até 80 caracteres), concreto, sem aspas;',
    '- factos: listas de textos curtos extraídos do texto — datas (de preferência em AAAA-MM-DD), pessoas (nomes próprios), lugares e temas; lista vazia quando não houver;',
    `- etapa: uma de ${ETAPAS.map((e) => `"${e}"`).join(', ')} — a fase da vida a que a fonte parece pertencer; usa "adulto" quando não for claro.`,
    'Devolve apenas JSON com esta forma:',
    '{"titulo":"...","narrativa":"...","factos":{"datas":[],"pessoas":[],"lugares":[],"temas":[]},"etapa":"adulto"}',
    `Texto da fonte "${trim(titulo, 200)}":`,
    texto.slice(0, limite),
  ].join('\n');
}

function providerFailure(error) {
  if (error instanceof ProviderError) {
    if (error.kind === 'timeout') return errors.providerTimeout();
    if (error.kind === 'extract') {
      return errors.sourceExtractionFailed(
        `${error.message} Copia o texto da página e cola-o à mão.`,
      );
    }
    if (error.kind === 'invalid') return errors.providerError(error.message);
    if (error.kind === 'missing_key') return errors.vidaUnavailable([error.message]);
  }
  return errors.providerError();
}

/**
 * Serviço das fontes próprias, com fornecedores injetáveis.
 * @param {{config: object, providers?: {extract?: Function, readDocument?: Function, gemini?: Function, fetchFn?: Function}}} options
 */
export function createSourcesService({ config, providers = {} }) {
  const fetchFn = providers.fetchFn || fetch;
  const extract =
    providers.extract ||
    ((url) =>
      tavilyExtract({
        apiKey: config.tavilyApiKey,
        url,
        timeoutMs: config.vidaExtractTimeoutMs,
        fetchFn,
      }));
  const readDocument = providers.readDocument || extractDocumentText;
  const gemini =
    providers.gemini ||
    ((prompt) =>
      geminiJson({
        apiKey: config.geminiApiKey,
        model: config.geminiModel,
        timeoutMs: config.vidaGeminiTimeoutMs,
        fetchFn,
        prompt,
      }));

  const hasTavily = Boolean(providers.extract || config.tavilyApiKey);
  const hasGemini = Boolean(providers.gemini || config.geminiApiKey);
  const maxChars = config.vidaMaxSourceChars || 200000;
  const geminiChars = config.vidaGeminiSourceChars || 12000;

  const missingKeysFor = (tipo) =>
    [
      (tipo === 'perfil' || tipo === 'artigo') && !hasTavily && 'TAVILY_API_KEY',
      !hasGemini && 'GEMINI_API_KEY',
    ].filter(Boolean);

  function ensureKeys(tipo) {
    const missing = missingKeysFor(tipo);
    if (missing.length) throw errors.vidaUnavailable(missing);
  }

  function normalizeText(raw) {
    return String(raw || '')
      .replace(/\r\n?/g, '\n')
      .replace(/\u0000/g, '')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function limitText(texto) {
    if (texto.length <= maxChars) return texto;
    return texto.slice(0, maxChars);
  }

  async function fromLink({ tipo, url, nome }) {
    ensureKeys(tipo);
    const cleanUrl = safeUrl(url);
    if (!cleanUrl) throw errors.validationError('Dados inválidos.', { url: 'Só endereços http(s).' });
    let page;
    try {
      page = await extract(cleanUrl);
    } catch (error) {
      throw providerFailure(error);
    }
    const texto = limitText(normalizeText(page && page.texto));
    if (texto.length < MIN_PAGE_TEXT) {
      throw errors.sourceExtractionFailed(
        'Esta página não deu texto legível — pode estar atrás de um início de sessão ou bloquear a leitura. Copia o texto da página e cola-o à mão.',
      );
    }
    return {
      tipo,
      titulo: trim(nome || page.titulo || domainOf(cleanUrl), 200),
      url: cleanUrl,
      nome: '',
      mime: '',
      texto,
    };
  }

  async function fromDocument({ nome, mime, buffer }) {
    ensureKeys('documento');
    let texto;
    try {
      texto = await readDocument({ buffer, mime, nome });
    } catch (error) {
      // Formato não suportado ou documento ilegível é culpa da fonte, não do serviço.
      if (error instanceof ProviderError && error.kind === 'invalid') {
        throw errors.sourceExtractionFailed(error.message);
      }
      throw providerFailure(error);
    }
    const limited = limitText(normalizeText(texto));
    if (!limited) {
      throw errors.sourceExtractionFailed(
        'O documento não deu texto. Se for um PDF digitalizado (só imagem), copia o texto e cola-o à mão.',
      );
    }
    return { tipo: 'documento', titulo: trim(nome, 200), url: '', nome, mime, texto: limited };
  }

  function fromText({ nome, texto }) {
    ensureKeys('texto');
    const limited = limitText(normalizeText(texto));
    if (limited.length < 40) {
      throw errors.validationError('Dados inválidos.', {
        texto: 'Escreve pelo menos 40 caracteres de texto.',
      });
    }
    return {
      tipo: 'texto',
      titulo: trim(nome, 200) || trim(limited.split('\n')[0], 200),
      url: '',
      nome: trim(nome, 200),
      mime: 'text/plain',
      texto: limited,
    };
  }

  /** Prepara o texto e pede ao Gemini a proposta de narrativa. */
  async function run(input) {
    const prepared =
      input.tipo === 'documento'
        ? await fromDocument(input)
        : input.tipo === 'texto'
          ? fromText(input)
          : await fromLink(input);

    let proposal;
    try {
      const raw = await gemini(
        proposalPrompt({
          ...prepared,
          limite: geminiChars,
        }),
      );
      proposal = cleanProposal(raw, prepared.titulo);
    } catch (error) {
      throw providerFailure(error);
    }

    return { ...prepared, ...proposal, caracteres: prepared.texto.length };
  }

  return { run, missingKeysFor, hasTavily, hasGemini };
}
