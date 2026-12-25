/** Regras das memórias e leitura emocional. Funções puras. */
import { STAGES, EMOTIONS, emotionById, stageById } from './constants.js';
import { formatPartial, parseDay, PRECISIONS } from './dates.js';
import { uid, mentions, plural, joinList } from './text.js';

/**
 * @typedef {object} Memory
 * @property {string} id
 * @property {import('./constants.js').StageId} stage
 * @property {string} title
 * @property {string} narrative
 * @property {string} people
 * @property {string} place
 * @property {string} bens
 * @property {string[]} emotions
 * @property {string} date ISO da criação
 * @property {string} [happenedAt] 'AAAA-MM-DD' em que aconteceu (o que falta fica a 01)
 * @property {'ano'|'mes'|'dia'} [happenedPrecision] o que se sabe mesmo dessa data
 * @property {boolean} [happenedEstimated] a data é uma estimativa
 * @property {string} [question] pergunta que a despertou
 * @property {string} [source] 'colaboracao' quando veio de um colaborador
 * @property {string} [collaboratorId]
 */

/** Cria uma memória limpa a partir dos campos do formulário. @returns {Memory} */
export function createMemory(input, now = new Date()) {
  const clean = (v) => String(v || '').trim();
  if (!clean(input.title)) throw new Error('A memória precisa de um título.');
  if (!clean(input.narrative)) throw new Error('A memória precisa de uma narrativa.');
  if (!stageById(input.stage)) throw new Error('Etapa desconhecida.');
  const memory = {
    id: input.id || uid('m'),
    stage: input.stage,
    title: clean(input.title),
    narrative: clean(input.narrative),
    people: clean(input.people),
    place: clean(input.place),
    bens: clean(input.bens),
    emotions: [...new Set(input.emotions || [])].filter(emotionById),
    date: input.date || now.toISOString(),
  };
  if (clean(input.happenedAt)) {
    const quando = clean(input.happenedAt);
    if (!parseDay(quando)) throw new Error('A data em que aconteceu não é válida.');
    const precision = PRECISIONS.includes(input.happenedPrecision)
      ? input.happenedPrecision
      : 'dia';
    memory.happenedAt = quando;
    memory.happenedPrecision = precision;
    // Sem dia não há data exata possível: a marca de estimativa é sempre verdadeira.
    memory.happenedEstimated = Boolean(input.happenedEstimated) || precision !== 'dia';
  }
  ['question', 'source', 'collaboratorId'].forEach((key) => {
    if (input[key]) memory[key] = input[key];
  });
  return memory;
}

/**
 * A data em que a memória aconteceu, escrita como quem conta: '1962',
 * 'março de 1962' ou '3 de março de 1962'. Só há texto quando o autor a deu.
 */
export function quandoAconteceu(memory = {}) {
  if (!memory.happenedAt) return '';
  const precision = PRECISIONS.includes(memory.happenedPrecision)
    ? memory.happenedPrecision
    : 'dia';
  const texto = formatPartial(memory.happenedAt, precision);
  if (!texto) return '';
  const aproximada = precision !== 'dia' || Boolean(memory.happenedEstimated);
  return aproximada ? `${texto} · data aproximada` : texto;
}

/** Chave cronológica: quando aconteceu e, sem isso, quando foi escrita. */
export const ordemDaMemoria = (memory) => String(memory.happenedAt || memory.date || '');

/** Memórias de uma etapa, da mais recente para a mais antiga. */
export const memoriesForStage = (memories, stageId) =>
  memories
    .filter((m) => m.stage === stageId)
    .sort((a, b) => ordemDaMemoria(b).localeCompare(ordemDaMemoria(a)));

/** Contagem de emoções, da mais para a menos frequente. */
export function emotionCounts(memories) {
  return EMOTIONS.map((e) => ({
    ...e,
    count: memories.filter((m) => (m.emotions || []).includes(e.id)).length,
  }))
    .filter((e) => e.count)
    .sort((a, b) => b.count - a.count);
}

/**
 * Tom emocional por etapa: média da valência das emoções marcadas, de -1 a 1.
 * `score` é null quando a etapa não tem emoções (não se inventa um valor neutro).
 */
export function stageScores(memories) {
  return STAGES.map((stage) => {
    const own = memories.filter((m) => m.stage === stage.id);
    const values = own.flatMap((m) =>
      (m.emotions || [])
        .map((id) => emotionById(id))
        .filter(Boolean)
        .map((e) => e.valence),
    );
    return {
      ...stage,
      count: own.length,
      score: values.length ? values.reduce((a, b) => a + b, 0) / values.length : null,
    };
  });
}

/** Números do Início. */
export function lifeStats(memories, age) {
  return {
    memories: memories.length,
    emotions: emotionCounts(memories).length,
    stages: new Set(memories.map((m) => m.stage)).size,
    years: age == null ? 0 : age,
  };
}

/** Biografia emocional em frases, só com o que os dados mostram. */
export function emotionalBiography(memories) {
  const counts = emotionCounts(memories);
  if (!counts.length) return [];
  const top = counts[0].count;
  const leaders = counts.filter((e) => e.count === top).slice(0, 3);
  const names = joinList(leaders.map((e) => e.name.toLowerCase()));
  const where = plural(top, 'memória', 'memórias');
  const lines = [
    leaders.length === 1
      ? `A emoção que mais regressa é ${names}, presente em ${where}.`
      : `As emoções que mais regressam são ${names}, cada uma em ${where}.`,
  ];
  const scored = stageScores(memories).filter((s) => s.score != null);
  if (scored.length > 1) {
    const sorted = [...scored].sort((a, b) => b.score - a.score);
    const [best, worst] = [sorted[0], sorted[sorted.length - 1]];
    if (best.score - worst.score > 0.15) {
      lines.push(
        `A etapa mais luminosa que contaste é ${best.name.toLowerCase()}; a mais exigente, ${worst.name.toLowerCase()}.`,
      );
    } else lines.push('O tom das etapas que contaste é parecido do princípio ao fim.');
  }
  const silent = STAGES.filter((s) => !memories.some((m) => m.stage === s.id));
  if (silent.length && silent.length < STAGES.length) {
    lines.push(`Ainda sem memórias: ${joinList(silent.map((s) => s.name.toLowerCase()))}.`);
  }
  return lines;
}

/** Memórias que mencionam uma pessoa (pelo nome) no campo Pessoas ou no texto. */
export const linkedMemoriesForPerson = (memories, person) =>
  memories.filter((m) => mentions(`${m.people} , ${m.title} , ${m.narrative}`, person.name));

/** Memórias que mencionam um bem (pela designação). */
export const linkedMemoriesForBem = (memories, bem) =>
  memories.filter((m) => mentions(`${m.bens} , ${m.title} , ${m.narrative}`, bem.label));
