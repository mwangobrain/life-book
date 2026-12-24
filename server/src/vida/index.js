// Vida Digital — pesquisa do nome em quatro frentes e triagem com o Gemini.
// O serviço não toca na base de dados: devolve o que encontrou e quem grava é a rota.
import { errors } from '../errors.js';
import { ProviderError, geminiJson, tavilySearch } from './providers.js';

export const TIPOS = Object.freeze(['perfil', 'noticia', 'publicacao', 'imagem']);
export const VEREDICTOS = Object.freeze(['verdadeiro', 'especulacao', 'falso']);
const MAX_FINDINGS = 60;

/** Domínios de perfis e redes sociais que interessam à primeira frente. */
const REDES = [
  'linkedin.com',
  'facebook.com',
  'instagram.com',
  'x.com',
  'twitter.com',
  'github.com',
  'youtube.com',
  'tiktok.com',
  'medium.com',
  'threads.net',
  'wikipedia.org',
];

const FONTES = {
  'linkedin.com': 'LinkedIn',
  'facebook.com': 'Facebook',
  'instagram.com': 'Instagram',
  'x.com': 'X',
  'twitter.com': 'X',
  'github.com': 'GitHub',
  'youtube.com': 'YouTube',
  'tiktok.com': 'TikTok',
  'medium.com': 'Medium',
  'threads.net': 'Threads',
  'wikipedia.org': 'Wikipédia',
};

/** Só endereços http(s); tudo o resto (javascript:, data:, …) é descartado. */
export function safeUrl(value) {
  try {
    const url = new URL(String(value));
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    return url.toString();
  } catch {
    return '';
  }
}

export function domainOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function sourceName(domain) {
  if (!domain) return 'Desconhecida';
  const known = Object.keys(FONTES).find((d) => domain === d || domain.endsWith(`.${d}`));
  return known ? FONTES[known] : domain;
}

function trim(text, max = 500) {
  const clean = String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${cut.slice(0, space > max / 2 ? space : max)}…`;
}

function dateOf(value) {
  if (!value) return '';
  const raw = String(value);
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : trim(raw, 40);
}

/** As quatro frentes do §2.11: perfis, notícias, publicações e imagens. */
export function buildFronts(fullName, context = '') {
  const extra = context ? ` ${context}` : '';
  return [
    {
      id: 'perfis',
      tipo: 'perfil',
      call: (tavily) =>
        tavily({ query: `"${fullName}"${extra}`, maxResults: 12, includeDomains: REDES }),
    },
    {
      id: 'noticias',
      tipo: 'noticia',
      call: (tavily) => tavily({ query: `"${fullName}"${extra}`, maxResults: 12, topic: 'news' }),
    },
    {
      id: 'publicacoes',
      tipo: 'publicacao',
      call: (tavily) =>
        tavily({
          query: `"${fullName}"${extra} artigo entrevista livro tese prémio publicação`,
          maxResults: 12,
        }),
    },
    {
      id: 'imagens',
      tipo: 'imagem',
      call: (tavily) => tavily({ query: `"${fullName}"${extra}`, maxResults: 6, includeImages: true }),
    },
  ];
}

function toCandidate({ tipo, titulo, url, resumo, imagemUrl, dataPublicacao }) {
  const dominio = domainOf(url);
  return {
    tipo,
    titulo: trim(titulo, 200),
    url,
    fonte: sourceName(dominio),
    dominio,
    dataPublicacao: dateOf(dataPublicacao),
    resumo: trim(resumo, 500),
    imagemUrl: safeUrl(imagemUrl),
  };
}

/** Junta os resultados das frentes e remove repetidos (endereço e título+domínio). */
export function collect(results, max = MAX_FINDINGS) {
  const seen = new Set();
  const found = [];
  const push = (candidate) => {
    if (!candidate.url || !candidate.titulo) return;
    const byUrl = candidate.url.replace(/\/+$/, '').toLowerCase();
    const byTitle = `${candidate.titulo.toLowerCase()}|${candidate.dominio}`;
    if (seen.has(byUrl) || seen.has(byTitle)) return;
    seen.add(byUrl);
    seen.add(byTitle);
    found.push(candidate);
  };
  results.forEach(({ tipo, data }) => {
    (data.results || []).forEach((r) => {
      const url = safeUrl(r.url);
      if (!url) return;
      push(
        toCandidate({
          tipo,
          titulo: r.title,
          url,
          resumo: r.content,
          imagemUrl: r.image,
          dataPublicacao: r.published_date || r.publishedDate,
        }),
      );
    });
    (data.images || []).forEach((image) => {
      const url = safeUrl(typeof image === 'string' ? image : image.url);
      if (!url) return;
      push(
        toCandidate({
          tipo,
          titulo: typeof image === 'string' ? 'Fotografia encontrada' : image.description,
          url,
          resumo: typeof image === 'string' ? '' : image.description,
          imagemUrl: url,
        }),
      );
    });
  });
  return found.slice(0, max);
}

function triagePrompt({ fullName, context, candidates }) {
  const items = candidates.map((c, i) => ({
    id: `i${i + 1}`,
    tipo: c.tipo,
    titulo: c.titulo,
    url: c.url,
    trecho: c.resumo.slice(0, 320),
  }));
  return [
    'És o assistente de triagem do módulo Vida Digital de um livro de memórias pessoal.',
    `A pessoa pesquisada é: "${fullName}".`,
    context ? `Contexto dado pelo próprio: ${context}.` : 'Sem contexto adicional.',
    'Recebes uma lista JSON de resultados da internet. Para cada item:',
    '1. decide se fala provavelmente da mesma pessoa; marca "outro": true quando for claramente outra pessoa com o mesmo nome (homónimo);',
    '2. classifica o tipo em "perfil", "noticia", "publicacao" ou "imagem";',
    '3. escreve um resumo em português de Portugal, com 1 a 2 frases, só com o que está no título, endereço e trecho — nunca inventes factos nem datas.',
    'Não mudes os ids. Devolve apenas JSON com a forma:',
    '{"sintese": "duas frases sobre o conjunto", "itens": [{"id": "i1", "tipo": "perfil", "resumo": "...", "outro": false}]}',
    'Lista:',
    JSON.stringify(items),
  ].join('\n');
}

function applyTriage(candidates, triage) {
  const byId = new Map(
    (Array.isArray(triage?.itens) ? triage.itens : [])
      .filter((item) => item && typeof item.id === 'string')
      .map((item) => [item.id, item]),
  );
  const kept = [];
  let homonimos = 0;
  candidates.forEach((candidate, i) => {
    const verdict = byId.get(`i${i + 1}`);
    if (!verdict) {
      kept.push(candidate);
      return;
    }
    const base = {
      ...candidate,
      tipo: TIPOS.includes(verdict.tipo) ? verdict.tipo : candidate.tipo,
      resumo: trim(verdict.resumo, 500) || candidate.resumo,
    };
    if (verdict.outro === true) {
      // Um provável homónimo não se esconde: fica na lista, sinalizado, para o
      // utilizador poder verificá-lo e marcá-lo como falso.
      homonimos += 1;
      kept.push({
        ...base,
        resumo: trim(`Provável homónimo — outra pessoa com o mesmo nome. ${base.resumo}`, 500),
      });
      return;
    }
    kept.push(base);
  });
  return { kept, discarded: 0, homonimos };
}

/**
 * Cria o serviço com os fornecedores injetáveis.
 * @param {{config: object, providers?: {tavily?: Function, gemini?: Function, fetchFn?: Function}}} options
 */
export function createVidaService({ config, providers = {} }) {
  const fetchFn = providers.fetchFn || fetch;
  const tavily =
    providers.tavily ||
    ((options) =>
      tavilySearch({
        apiKey: config.tavilyApiKey,
        timeoutMs: config.vidaTavilyTimeoutMs,
        fetchFn,
        ...options,
      }));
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

  // Um fornecedor injetado (testes) não precisa de chave; só os reais precisam.
  const hasTavily = Boolean(providers.tavily || config.tavilyApiKey);
  const hasGemini = Boolean(providers.gemini || config.geminiApiKey);
  const missingKeys = () =>
    [!hasTavily && 'TAVILY_API_KEY', !hasGemini && 'GEMINI_API_KEY'].filter(Boolean);

  /**
   * Corre as quatro frentes e a triagem. Não grava nada.
   * Lança `ApiError` quando não há chaves ou quando nenhuma frente respondeu.
   */
  async function run({ fullName, context = '' }) {
    const missing = missingKeys();
    if (missing.length) throw errors.vidaUnavailable(missing);

    const fronts = buildFronts(fullName, context);
    const settled = await Promise.allSettled(fronts.map((front) => front.call(tavily)));
    const answered = [];
    const failed = [];
    settled.forEach((result, i) => {
      if (result.status === 'fulfilled') answered.push({ tipo: fronts[i].tipo, data: result.value || {} });
      else failed.push(fronts[i].id);
    });
    if (!answered.length) {
      const timedOut = settled.some((r) => r.status === 'rejected' && r.reason?.kind === 'timeout');
      throw timedOut ? errors.providerTimeout() : errors.providerError();
    }

    const candidates = collect(answered, config.vidaMaxFindings || MAX_FINDINGS);
    if (!candidates.length) {
      return { estado: 'vazio', resumo: '', findings: [], descartados: 0, falhas: failed };
    }

    let findings = candidates;
    let discarded = 0;
    let resumo = '';
    try {
      const triage = await gemini(triagePrompt({ fullName, context, candidates }));
      const applied = applyTriage(candidates, triage);
      findings = applied.kept;
      discarded = applied.discarded;
      resumo = trim(triage?.sintese, 400);
    } catch {
      // Sem triagem os achados continuam a valer: ficam por marcar, com o trecho da fonte.
      failed.push('triagem');
    }

    const estado = failed.length ? 'parcial' : findings.length ? 'pronta' : 'vazio';
    return { estado, resumo, findings, descartados: discarded, falhas: failed };
  }

  return { missingKeys, run };
}

export { ProviderError };
