/**
 * Leitura do mapa emocional: o que as memórias mostram, em palavras.
 *
 * Nunca diagnostica nem rotula: conta o que existe no acervo (etapas contadas,
 * etapas silenciosas, emoções que regressam, memórias sem emoção ou sem data) e
 * deixa perguntas para continuar. Funções puras.
 */
import { QUESTIONS, STAGES } from './constants.js';
import { emotionCounts, stageScores } from './memories.js';
import { ageAt, stageForAge } from './dates.js';
import { joinList, plural } from './text.js';

/**
 * @typedef {{id: string, texto: string}} Observacao
 * @typedef {{etapa: string, nome: string, texto: string}} Convite
 */

/**
 * @param {object[]} memories
 * @param {{birthDate?: string, now?: Date}} [options]
 * @returns {{observacoes: Observacao[], convites: Convite[]}}
 */
export function lerMapa(memories = [], { birthDate = '', now = new Date() } = {}) {
  const convites = (etapas) =>
    etapas.slice(0, 3).map((s) => ({ etapa: s.id, nome: s.name, texto: QUESTIONS[s.id][0] }));

  if (!memories.length) {
    const atual = stageForAge(ageAt(birthDate, now));
    return {
      observacoes: [
        {
          id: 'vazio',
          texto:
            'Ainda não há memórias. O mapa desenha-se à medida que fores contando — e a primeira pergunta já está escolhida.',
        },
      ],
      convites: convites([atual]),
    };
  }

  const observacoes = [];
  const porEtapa = STAGES.map((s) => ({
    id: s.id,
    name: s.name,
    count: memories.filter((m) => m.stage === s.id).length,
  }));
  const comMemorias = porEtapa.filter((s) => s.count > 0).sort((a, b) => b.count - a.count);
  const vazias = porEtapa.filter((s) => s.count === 0);

  if (vazias.length && vazias.length < STAGES.length) {
    observacoes.push({
      id: 'silencios',
      texto: `Ainda não há memórias de ${joinList(vazias.map((s) => s.name.toLowerCase()))}.`,
    });
  }

  if (comMemorias.length > 1 && comMemorias[0].count > comMemorias[1].count) {
    observacoes.push({
      id: 'foco',
      texto: `${comMemorias[0].name} é a etapa mais contada, com ${plural(
        comMemorias[0].count,
        'memória',
        'memórias',
      )}.`,
    });
  }

  const emocoes = emotionCounts(memories);
  if (
    emocoes.length &&
    emocoes[0].count >= 2 &&
    (emocoes.length === 1 || emocoes[0].count > emocoes[1].count)
  ) {
    const emocao = emocoes[0];
    const onde = comMemorias
      .map((s) => ({
        ...s,
        n: memories.filter((m) => m.stage === s.id && (m.emotions || []).includes(emocao.id))
          .length,
      }))
      .sort((a, b) => b.n - a.n)[0];
    observacoes.push({
      id: 'emocao',
      texto:
        `${emocao.name} é a emoção que mais regressa: ${plural(emocao.count, 'memória', 'memórias')}` +
        (onde && onde.n ? `, ${onde.n} delas na ${onde.name.toLowerCase()}.` : '.'),
    });
  }

  const pontuadas = stageScores(memories).filter((s) => s.score != null);
  if (pontuadas.length > 1) {
    const ordenadas = [...pontuadas].sort((a, b) => b.score - a.score);
    const maisLeve = ordenadas[0];
    const maisExigente = ordenadas[ordenadas.length - 1];
    if (maisLeve.score - maisExigente.score > 0.15) {
      observacoes.push({
        id: 'tom',
        texto: `O tom mais luminoso está na ${maisLeve.name.toLowerCase()}; o mais exigente, na ${maisExigente.name.toLowerCase()}.`,
      });
    }
  }

  const semEmocoes = memories.filter((m) => !(m.emotions || []).length).length;
  if (semEmocoes) {
    observacoes.push({
      id: 'sem-emocoes',
      texto: `${plural(
        semEmocoes,
        'memória está',
        'memórias estão',
      )} sem emoções marcadas — essas o mapa não mostra.`,
    });
  }

  const semData = memories.filter((m) => !m.happenedAt).length;
  if (semData) {
    observacoes.push({
      id: 'sem-data',
      texto: `${plural(
        semData,
        'memória ainda não diz',
        'memórias ainda não dizem',
      )} quando aconteceu — basta o ano.`,
    });
  }

  return {
    observacoes,
    convites: convites([...porEtapa].sort((a, b) => a.count - b.count)),
  };
}
