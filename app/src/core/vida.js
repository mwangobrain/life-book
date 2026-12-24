/** Vida Digital: plano de pesquisa e comparação com o perfil. Funções puras. */
import { STAGES, VIDA_BLOCOS, VIDA_STATUS, VIDA_TIPOS } from './constants.js';
import { createMemory } from './memories.js';
import { normalize } from './text.js';
import { formatDate } from './dates.js';

export function createVidaPlan(data, now = new Date()) {
  return {
    ...data,
    generatedAt: now.toISOString(),
    blocks: VIDA_BLOCOS.map(({ id }) => ({ id, status: 'pending' })),
  };
}

export function setBlockStatus(plan, blockId, status, now = new Date()) {
  return {
    ...plan,
    blocks: plan.blocks.map((b) =>
      b.id === blockId ? { ...b, status, validatedAt: now.toISOString() } : b,
    ),
  };
}

/** Diferenças entre o que se escreveu no plano e o que está no perfil. @returns {string[]} */
export function compareWithProfile(plan, profile) {
  const diffs = [];
  if (normalize(plan.name) !== normalize(profile.fullName)) {
    diffs.push(`O nome no plano é “${plan.name}”; no perfil é “${profile.fullName}”.`);
  }
  if (plan.birth && plan.birth !== profile.birthDate) {
    diffs.push(
      `A data de nascimento no plano é ${formatDate(plan.birth)}; no perfil é ${formatDate(profile.birthDate)}.`,
    );
  }
  if (plan.marital && plan.marital !== profile.maritalStatus) {
    diffs.push(
      `O estado civil no plano é “${plan.marital}”; no perfil é “${profile.maritalStatus}”.`,
    );
  }
  return diffs;
}

/** Regista o que se encontrou num bloco. */
export const setBlockNotes = (plan, blockId, notes) => ({
  ...plan,
  blocks: plan.blocks.map((b) => (b.id === blockId ? { ...b, notes } : b)),
});

/* ---------- Pesquisa automática (contrato §12) ---------- */

const TIPOS = VIDA_TIPOS.map((t) => t.id);

export const isVerdict = (value) => Object.keys(VIDA_STATUS).includes(value);

const text = (value) => (value == null ? '' : String(value));

/** Achado devolvido pelo servidor → registo da coleção `vidaFindings`. */
export function findingFromServer(raw, searchId = '') {
  return {
    id: text(raw && raw.id),
    searchId: text(raw && raw.searchId) || text(searchId),
    tipo: TIPOS.includes(raw && raw.tipo) ? raw.tipo : 'publicacao',
    titulo: text(raw && raw.titulo) || 'Sem título',
    url: text(raw && raw.url),
    fonte: text(raw && raw.fonte),
    dominio: text(raw && raw.dominio),
    dataPublicacao: text(raw && raw.dataPublicacao),
    resumo: text(raw && raw.resumo),
    // Só miniaturas http(s): o resto seria conteúdo ativo dentro da página.
    imagemUrl: /^https?:\/\//i.test(text(raw && raw.imagemUrl)) ? raw.imagemUrl : '',
    veredicto: isVerdict(raw && raw.veredicto) ? raw.veredicto : '',
    marcadoEm: text(raw && raw.marcadoEm),
  };
}

/** Pesquisa devolvida pelo servidor → registo da coleção `vidaSearches`. */
export function searchFromServer(raw) {
  return {
    id: text(raw && raw.id),
    fullName: text(raw && raw.fullName),
    context: text(raw && raw.context),
    status: ['pronta', 'parcial', 'vazio'].includes(raw && raw.status) ? raw.status : 'pronta',
    summary: text(raw && raw.summary),
    createdAt: text(raw && raw.createdAt) || new Date().toISOString(),
  };
}

/** Quantos achados em cada estado. */
export function countVerdicts(findings) {
  const counts = { total: findings.length, porMarcar: 0, verdadeiro: 0, especulacao: 0, falso: 0 };
  findings.forEach((f) => {
    if (isVerdict(f.veredicto)) counts[f.veredicto] += 1;
    else counts.porMarcar += 1;
  });
  return counts;
}

/** `todos`, `porMarcar` ou um veredicto. */
export const filterFindings = (findings, filter = 'todos') =>
  filter === 'todos'
    ? findings
    : findings.filter((f) =>
        filter === 'porMarcar' ? !isVerdict(f.veredicto) : f.veredicto === filter,
      );

/** Data de publicação mais recente primeiro; sem data vai para o fim. */
function byPublished(a, b) {
  const ta = Date.parse(a.dataPublicacao) || 0;
  const tb = Date.parse(b.dataPublicacao) || 0;
  if (ta !== tb) return tb - ta;
  return String(a.titulo).localeCompare(String(b.titulo));
}

/** Agrupa por tipo, pela ordem do contrato, e só devolve grupos com achados. */
export function groupFindings(findings, filter = 'todos') {
  const visible = filterFindings(findings, filter);
  return VIDA_TIPOS.map((tipo) => ({
    id: tipo.id,
    name: tipo.name,
    items: visible.filter((f) => f.tipo === tipo.id).sort(byPublished),
  })).filter((group) => group.items.length > 0);
}

/**
 * Dá para começar uma pesquisa? A conta no servidor e a ligação são obrigatórias —
 * sem elas mostra-se o que já está guardado e explica-se o que falta.
 * @returns {{ok: boolean, reason: ''|'sem-conta'|'offline'}}
 */
export function searchReadiness({ hasApi = false, online = true } = {}) {
  if (!hasApi) return { ok: false, reason: 'sem-conta' };
  if (!online) return { ok: false, reason: 'offline' };
  return { ok: true, reason: '' };
}

/* ---------- Fontes próprias (contrato §13) ---------- */

/** Tipos de fonte aceites, pela ordem em que aparecem no formulário. */
export const VIDA_SOURCE_TIPOS = Object.freeze([
  ['perfil', 'Perfil social'],
  ['artigo', 'Artigo'],
  ['documento', 'Documento'],
  ['texto', 'Texto colado'],
]);

export const VIDA_SOURCE_ESTADOS = Object.freeze({
  proposta: 'Proposta',
  aprovada: 'Aprovada',
  rejeitada: 'Rejeitada',
});

export const sourceTypeLabel = (tipo) =>
  (VIDA_SOURCE_TIPOS.find(([id]) => id === tipo) || [])[1] || 'Fonte';

/** Só se guardam endereços http(s): o resto seria conteúdo ativo dentro da página. */
const safeHttpUrl = (value) => (/^https?:\/\//i.test(text(value)) ? text(value) : '');

const factList = (value) => {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  return value
    .map((item) => text(item).trim())
    .filter((item) => {
      const key = item.toLowerCase();
      if (!item || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 20);
};

/** Factos propostos → forma fixa, para o ecrã nunca receber outra coisa. */
export function factsFromServer(raw) {
  const factos = raw && typeof raw === 'object' ? raw : {};
  return {
    datas: factList(factos.datas),
    pessoas: factList(factos.pessoas),
    lugares: factList(factos.lugares),
    temas: factList(factos.temas),
  };
}

/** Fonte devolvida pelo servidor → registo que o ecrã usa. */
export function sourceFromServer(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const tipo = VIDA_SOURCE_TIPOS.some(([id]) => id === source.tipo) ? source.tipo : 'artigo';
  const etapa = STAGES.some((s) => s.id === source.etapa) ? source.etapa : 'adulto';
  return {
    id: text(source.id),
    tipo,
    titulo: text(source.titulo) || 'Sem título',
    url: safeHttpUrl(source.url),
    nome: text(source.nome),
    mime: text(source.mime),
    estado: Object.keys(VIDA_SOURCE_ESTADOS).includes(source.estado) ? source.estado : 'proposta',
    etapa,
    narrativa: text(source.narrativa),
    factos: factsFromServer(source.factos),
    caracteres: Number.isFinite(source.caracteres) ? source.caracteres : 0,
    preview: text(source.preview),
    criadaEm: text(source.criadaEm),
    atualizadaEm: text(source.atualizadaEm),
    aprovadaEm: text(source.aprovadaEm),
  };
}

/** Lista de factos num campo de texto (separados por vírgulas). */
export const factsToText = (list) => (Array.isArray(list) ? list.join(', ') : '');

/** Campo de texto de volta a lista de factos, sem repetidos. */
export const factsFromText = (value) => factList(String(value || '').split(','));

/**
 * A memória que a aprovação cria no livro. O id deriva da fonte (tal como nos
 * contributos), para aprovar duas vezes não duplicar.
 */
export function memoryFromSource(source, now = new Date()) {
  const dates = (source.factos && source.factos.datas) || [];
  const parsed = dates.map((value) => Date.parse(value)).find(Number.isFinite);
  return createMemory(
    {
      id: `m_${source.id}`,
      stage: source.etapa,
      title: source.titulo,
      narrative: source.narrativa,
      people: factsToText(source.factos && source.factos.pessoas),
      place: factsToText(source.factos && source.factos.lugares),
      emotions: [],
      date: parsed ? new Date(parsed).toISOString() : source.criadaEm || now.toISOString(),
      source: source.url || source.nome || 'fonte',
    },
    now,
  );
}

/** Junta os campos livres do formulário num contexto curto para a pesquisa. */
export function buildContext({ birth = '', city = '', job = '' } = {}) {
  return [birth && `nascimento ${birth}`, city, job]
    .map((part) => String(part || '').trim())
    .filter(Boolean)
    .join(', ')
    .slice(0, 300);
}
