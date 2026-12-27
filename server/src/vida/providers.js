// Fornecedores externos da Vida Digital: Tavily (pesquisa) e Gemini (triagem).
// Nunca são chamados nos testes: o serviço recebe estes módulos por injeção.

const TAVILY_URL = 'https://api.tavily.com/search';
const TAVILY_EXTRACT_URL = 'https://api.tavily.com/extract';
const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

/** Falha de um fornecedor externo, já sem detalhes internos. */
export class ProviderError extends Error {
  /** @param {'timeout'|'http'|'invalid'|'missing_key'} kind */
  constructor(kind, status = 0, message = '') {
    super(message || 'O fornecedor de pesquisa não respondeu como esperado.');
    this.name = 'ProviderError';
    this.kind = kind;
    this.status = status;
  }
}

async function fetchJson(url, { method = 'POST', headers = {}, body, timeoutMs = 15000, fetchFn = fetch }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchFn(url, {
      method,
      headers: { 'Content-Type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await response.text();
    if (!response.ok) {
      throw new ProviderError('http', response.status, `Resposta ${response.status} do fornecedor.`);
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new ProviderError('invalid', response.status, 'O fornecedor devolveu algo que não é JSON.');
    }
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    if (error && (error.name === 'AbortError' || error.name === 'TimeoutError')) {
      throw new ProviderError('timeout', 0, 'O fornecedor demorou demasiado tempo a responder.');
    }
    throw new ProviderError('http', 0, 'Não foi possível falar com o fornecedor.');
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Uma pesquisa Tavily. `includeImages` pede também fotografias com descrição.
 * @returns {Promise<{results: object[], images: object[]}>}
 */
export async function tavilySearch({
  apiKey,
  query,
  maxResults = 12,
  topic = 'general',
  includeDomains = [],
  includeImages = false,
  timeoutMs = 15000,
  fetchFn = fetch,
}) {
  if (!apiKey) throw new ProviderError('missing_key', 0, 'Falta a chave da Tavily.');
  const body = {
    query,
    max_results: maxResults,
    search_depth: 'basic',
    topic,
    include_answer: false,
    include_raw_content: false,
    include_images: includeImages,
    include_image_descriptions: includeImages,
  };
  if (includeDomains.length) body.include_domains = includeDomains;
  const data = await fetchJson(TAVILY_URL, {
    headers: { Authorization: `Bearer ${apiKey}` },
    body: { ...body, api_key: apiKey },
    timeoutMs,
    fetchFn,
  });
  return {
    results: Array.isArray(data.results) ? data.results : [],
    images: Array.isArray(data.images) ? data.images : [],
  };
}

/**
 * Extrai o texto de uma página pública com a Tavily (`/extract`).
 * Páginas atrás de um início de sessão não vêm: a resposta traz o endereço em
 * `failedResults` e o serviço transforma isso numa recusa explicada.
 * @returns {Promise<{url: string, texto: string}>}
 */
export async function tavilyExtract({ apiKey, url, timeoutMs = 20000, fetchFn = fetch }) {
  if (!apiKey) throw new ProviderError('missing_key', 0, 'Falta a chave da Tavily.');
  const data = await fetchJson(TAVILY_EXTRACT_URL, {
    headers: { Authorization: `Bearer ${apiKey}` },
    body: { urls: [url], extract_depth: 'basic', api_key: apiKey },
    timeoutMs,
    fetchFn,
  });
  const results = Array.isArray(data.results) ? data.results : [];
  const failed = Array.isArray(data.failed_results) ? data.failed_results : [];
  const page = results.find((r) => String(r.raw_content || '').trim());
  if (!page) {
    const reason = failed[0];
    const detail =
      reason && typeof reason === 'object' ? String(reason.error || reason.message || '') : '';
    throw new ProviderError(
      'extract',
      0,
      detail || 'A página não devolveu texto legível. Pode estar atrás de um início de sessão.',
    );
  }
  return {
    url: String(page.url || url),
    texto: String(page.raw_content || ''),
    titulo: String(page.title || ''),
  };
}

/**
 * Uma chamada ao Gemini que devolve o JSON pedido no `prompt`.
 * @returns {Promise<object>}
 */
export async function geminiJson({ apiKey, model, prompt, timeoutMs = 25000, fetchFn = fetch }) {
  if (!apiKey) throw new ProviderError('missing_key', 0, 'Falta a chave do Gemini.');
  const url = `${GEMINI_BASE}/${encodeURIComponent(model)}:generateContent`;
  const data = await fetchJson(url, {
    headers: { 'x-goog-api-key': apiKey },
    body: {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.2, responseMimeType: 'application/json' },
    },
    timeoutMs,
    fetchFn,
  });
  const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  if (!text.trim()) throw new ProviderError('invalid', 0, 'O Gemini devolveu uma resposta vazia.');
  try {
    return JSON.parse(text);
  } catch {
    throw new ProviderError('invalid', 0, 'O Gemini devolveu uma resposta ilegível.');
  }
}

/**
 * Uma chamada ao Gemini com um áudio em base64: devolve o texto transcrito (§16).
 * O áudio segue como `inlineData` — o mesmo ficheiro pode ir até 20 MB, o limite da API.
 * @returns {Promise<string>}
 */
export async function geminiTranscribe({
  apiKey,
  model,
  audioBase64,
  mimeType,
  prompt,
  timeoutMs = 45000,
  fetchFn = fetch,
}) {
  if (!apiKey) throw new ProviderError('missing_key', 0, 'Falta a chave do Gemini.');
  const url = `${GEMINI_BASE}/${encodeURIComponent(model)}:generateContent`;
  const data = await fetchJson(url, {
    headers: { 'x-goog-api-key': apiKey },
    body: {
      contents: [
        {
          role: 'user',
          parts: [
            { inlineData: { mimeType, data: audioBase64 } },
            { text: prompt },
          ],
        },
      ],
      generationConfig: { temperature: 0 },
    },
    timeoutMs,
    fetchFn,
  });
  const text =
    data?.candidates?.[0]?.content?.parts
      ?.map((p) => (typeof p.text === 'string' ? p.text : ''))
      .join('')
      .trim() || '';
  if (!text) throw new ProviderError('invalid', 0, 'O Gemini não devolveu texto para este áudio.');
  return text;
}

/**
 * Uma imagem a partir de um texto (§20). O modelo devolve a imagem em `inlineData`.
 * Devolve `{ base64, mimeType }` — quem chama decide se a guarda.
 * @param {{apiKey: string, model: string, prompt: string, timeoutMs?: number, fetchFn?: typeof fetch}} options
 */
export async function geminiImage({
  apiKey,
  model,
  prompt,
  timeoutMs = 60000,
  fetchFn = fetch,
}) {
  if (!apiKey) throw new ProviderError('missing_key', 0, 'Falta a chave do Gemini.');
  const url = `${GEMINI_BASE}/${encodeURIComponent(model)}:generateContent`;
  // Sem `responseModalities`: os modelos de imagem devolvem a imagem por omissão e
  // alguns recusam um pedido que peça só imagem. Procuramos a parte certa na resposta.
  const data = await fetchJson(url, {
    headers: { 'x-goog-api-key': apiKey },
    body: { contents: [{ role: 'user', parts: [{ text: prompt }] }] },
    timeoutMs,
    fetchFn,
  });
  const partes = data?.candidates?.[0]?.content?.parts || [];
  const imagem = partes.find((p) => p && p.inlineData && p.inlineData.data);
  if (!imagem) {
    throw new ProviderError('invalid', 0, 'O Gemini não devolveu nenhuma imagem.');
  }
  return {
    base64: String(imagem.inlineData.data),
    mimeType: imagem.inlineData.mimeType || 'image/png',
  };
}

/**
 * Uma conversa com o Gemini (§17): histórico de mensagens e uma instrução de sistema.
 * Devolve o texto da resposta. Nada é guardado: quem chama decide o que fazer com ele.
 * @param {{apiKey: string, model: string, messages: {role: 'user'|'acompanhante', text: string}[], system: string, timeoutMs?: number, fetchFn?: typeof fetch}} options
 * @returns {Promise<string>}
 */
export async function geminiChat({
  apiKey,
  model,
  messages,
  system,
  timeoutMs = 45000,
  fetchFn = fetch,
}) {
  if (!apiKey) throw new ProviderError('missing_key', 0, 'Falta a chave do Gemini.');
  const url = `${GEMINI_BASE}/${encodeURIComponent(model)}:generateContent`;
  const data = await fetchJson(url, {
    headers: { 'x-goog-api-key': apiKey },
    body: {
      systemInstruction: { parts: [{ text: system }] },
      contents: messages.map((m) => ({
        role: m.role === 'acompanhante' ? 'model' : 'user',
        parts: [{ text: m.text }],
      })),
      generationConfig: { temperature: 0.7, maxOutputTokens: 900 },
    },
    timeoutMs,
    fetchFn,
  });
  const text =
    (data?.candidates?.[0]?.content?.parts || [])
      .map((p) => (typeof p.text === 'string' ? p.text : ''))
      .join('')
      .trim() || '';
  if (!text) throw new ProviderError('invalid', 0, 'O Gemini não devolveu resposta.');
  return text;
}
