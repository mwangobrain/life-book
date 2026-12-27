/**
 * Forma dos registos. Tudo o que vem de fora (cópia, sincronização, v1) passa por aqui
 * antes de ser escrito. Funções puras.
 */
import {
  STAGES,
  EMOTIONS,
  PERSON_STATUS,
  BEM_CATEGORIES,
  BEM_STATUS,
  VIDA_BLOCOS,
  VIDA_STATUS,
  VIDA_TIPOS,
  SEAL_KINDS,
} from './constants.js';

/** Versão do formato das cópias de segurança e dos snapshots. */
export const SCHEMA_VERSION = 2;

/** Coleções de um perfil, também nomes das object stores. */
export const COLLECTIONS = Object.freeze([
  'profile',
  'memories',
  'people',
  'bens',
  'collaborators',
  'audio',
  'notes',
  'seals',
  'vida',
  'vidaSearches',
  'vidaFindings',
  'conversas',
  'rascunhos',
  'videos',
  'conflicts',
]);

const MAX_TEXT = 500000;

const str = (v) => {
  if (v == null) return '';
  if (typeof v !== 'string' || v.length > MAX_TEXT) throw new Error('texto inválido');
  return v;
};
const id = (v) => {
  if (typeof v !== 'string' || !/^[\w:.-]{1,200}$/.test(v))
    throw new Error('identificador inválido');
  return v;
};
const optionalId = (v) => (v ? id(v) : '');
const required = (v) => {
  if (!str(v).trim()) throw new Error('campo obrigatório em falta');
  return v;
};
const bool = (v) => v === true;
const num = (v) => (Number.isFinite(v) && v >= 0 ? v : 0);
const oneOf = (options, fallback) => (v) => {
  if (options.includes(v)) return v;
  if (fallback !== undefined) return fallback;
  throw new Error(`valor desconhecido: ${String(v).slice(0, 40)}`);
};
const list = (item) => (v) => {
  if (v == null) return [];
  if (!Array.isArray(v)) throw new Error('lista inválida');
  return v.map(item);
};
const shape = (fields) => (v) => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('registo inválido');
  return Object.fromEntries(Object.entries(fields).map(([k, clean]) => [k, clean(v[k])]));
};

const stage = oneOf(STAGES.map((s) => s.id));
const emotionIds = EMOTIONS.map((e) => e.id);
const base = { id, updatedAt: str };

const RECORDS = {
  profile: shape({
    ...base,
    fullName: required,
    birthDate: str,
    maritalStatus: str,
    zodiacEnabled: bool,
    createdAt: str,
  }),
  // Video-memórias (§26): o vídeo fica no dispositivo; aqui só os metadados e a ligação.
  videos: shape({
    ...base,
    titulo: required,
    data: str,
    duracao: num,
    mimeType: str,
    blobId: id,
    posterId: optionalId,
    transcricao: str,
    memoriaId: optionalId,
    selado: bool,
    criadoEm: str,
  }),
  // Importação (§24): memórias que vieram de um ficheiro e esperam revisão do autor.
  // Não entram no livro, na linha do tempo nem na busca enquanto forem rascunho.
  rascunhos: shape({
    ...base,
    origem: str,
    titulo: required,
    etapa: stage,
    narrativa: required,
    pessoas: str,
    lugar: str,
    bens: str,
    emocoes: (v) => list(str)(v).filter((e) => emotionIds.includes(e)),
    quando: str,
    precisao: oneOf(['ano', 'mes', 'dia'], 'dia'),
    nota: str,
    criadoEm: str,
  }),
  // Conversa segura (§17): só o envelope cifrado, as datas e a contagem. Nada em claro.
  conversas: shape({
    ...base,
    createdAt: str,
    lastAt: str,
    count: num,
    envelope: shape({
      v: num,
      alg: str,
      iterations: num,
      salt: str,
      iv: str,
      ct: str,
    }),
  }),
  memories: shape({
    ...base,
    stage,
    title: required,
    narrative: str,
    people: str,
    place: str,
    bens: str,
    emotions: (v) => list(str)(v).filter((e) => emotionIds.includes(e)),
    date: str,
    happenedAt: str,
    happenedPrecision: oneOf(['ano', 'mes', 'dia'], 'dia'),
    happenedEstimated: bool,
    question: str,
    source: str,
    collaboratorId: optionalId,
    imageId: optionalId,
    videoId: optionalId,
  }),
  people: shape({
    ...base,
    name: required,
    relation: str,
    status: oneOf(Object.keys(PERSON_STATUS), 'vivo'),
    birth_date: str,
    death_date: str,
    notes: str,
    inBook: bool,
    createdAt: str,
    // Árvore das pessoas (§27): o grupo, de quem é filho e a fotografia do cartão.
    grupo: oneOf(['familia', 'amigos', 'colegas', 'outros'], 'familia'),
    parents: (v) => (v == null ? [] : list(id)(v).slice(0, 2)),
    imageId: optionalId,
  }),
  bens: shape({
    ...base,
    label: required,
    category: oneOf(Object.keys(BEM_CATEGORIES), 'outros'),
    acquisition_date: str,
    value_est: (v) => (typeof v === 'number' ? String(v) : str(v)),
    description: str,
    is_first: bool,
    is_peak: bool,
    status: oneOf(Object.keys(BEM_STATUS), 'em_uso'),
    imageId: optionalId,
    createdAt: str,
  }),
  collaborators: shape({
    ...base,
    name: required,
    relation: str,
    scope: str,
    createdAt: str,
    contributions: list(
      shape({
        ...base,
        title: required,
        narrative: str,
        people: str,
        period: str,
        stage,
        date: str,
        status: oneOf(['pending', 'approved', 'rejected']),
        submittedAt: str,
      }),
    ),
  }),
  audio: shape({ ...base, title: str, date: str, duration: num, mimeType: str, blobId: id }),
  notes: shape({ ...base, title: str, text: required, createdAt: str }),
  seals: shape({
    ...base,
    kind: oneOf(Object.keys(SEAL_KINDS)),
    recipient: required,
    openDate: str,
    sealedAt: str,
    sealedBy: str,
    envelope: shape({
      v: num,
      alg: str,
      iterations: num,
      salt: required,
      iv: required,
      ct: required,
    }),
  }),
  vida: shape({
    ...base,
    name: str,
    birth: str,
    marital: str,
    generatedAt: str,
    blocks: list(
      shape({
        id: oneOf(VIDA_BLOCOS.map((b) => b.id)),
        status: oneOf(['pending', ...Object.keys(VIDA_STATUS)], 'pending'),
        validatedAt: str,
        notes: str,
      }),
    ),
  }),
  vidaSearches: shape({
    ...base,
    fullName: required,
    context: str,
    status: oneOf(['pronta', 'parcial', 'vazio'], 'pronta'),
    summary: str,
    createdAt: str,
  }),
  vidaFindings: shape({
    ...base,
    searchId: required,
    tipo: oneOf(
      VIDA_TIPOS.map((t) => t.id),
      'publicacao',
    ),
    titulo: required,
    url: required,
    fonte: str,
    dominio: str,
    dataPublicacao: str,
    resumo: str,
    imagemUrl: str,
    veredicto: oneOf(['', ...Object.keys(VIDA_STATUS)], ''),
    marcadoEm: str,
  }),
};

/** Uma versão preterida numa fusão, guardada para o utilizador decidir. */
RECORDS.conflicts = (raw) => {
  const conflict = shape({
    ...base,
    collection: oneOf(COLLECTIONS.filter((c) => c !== 'conflicts')),
    recordId: id,
  })(raw);
  return { ...conflict, record: RECORDS[conflict.collection](raw.record) };
};

/**
 * Devolve uma cópia do registo só com os campos conhecidos, ou lança erro.
 * Os textos ficam exatamente como vieram: os envelopes dependem disso.
 */
export function cleanRecord(collection, raw) {
  try {
    return RECORDS[collection](raw);
  } catch (error) {
    throw new Error(`Registo inválido em “${collection}”: ${error.message}.`);
  }
}

/** Snapshot vazio. */
export const emptySnapshot = () => ({
  ...Object.fromEntries(COLLECTIONS.map((c) => [c, []])),
  tombstones: [],
});

/** Valida um snapshot inteiro vindo de fora. */
export function cleanSnapshot(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('O conteúdo não é uma cópia do Livro Vivo.');
  if (!Number.isInteger(raw.schemaVersion)) throw new Error('Falta a versão do formato.');
  if (raw.schemaVersion > SCHEMA_VERSION) {
    throw new Error('Esta cópia foi feita por uma versão mais recente. Atualiza a aplicação.');
  }
  const out = emptySnapshot();
  COLLECTIONS.forEach((name) => {
    out[name] = list((r) => cleanRecord(name, r))(raw[name]);
  });
  out.tombstones = list(shape({ id, deletedAt: required }))(raw.tombstones);
  return out;
}
