/** Montagem dos capítulos do Livro. Funções puras. */
import { stageById } from './constants.js';
import { byDateDesc } from './text.js';

const CLASSIC = [
  {
    id: 'cap-1',
    numeral: 'I',
    title: 'Infância e Adolescência',
    stages: ['infantil', 'adolescente'],
  },
  { id: 'cap-2', numeral: 'II', title: 'Juventude e Adulto', stages: ['juventude', 'adulto'] },
  { id: 'cap-3', numeral: 'III', title: 'Maturidade e Legado', stages: ['maturidade'] },
];

/** Capítulos I–III, com as memórias de cada etapa por ordem de escrita. */
export function buildBookSections(memories) {
  return CLASSIC.map((chapter) => {
    const parts = chapter.stages
      .map((id) => ({
        stage: stageById(id),
        memories: memories.filter((m) => m.stage === id).sort((a, b) => byDateDesc(b, a)),
      }))
      .filter((p) => p.memories.length);
    return { id: chapter.id, numeral: chapter.numeral, title: chapter.title, parts };
  });
}

/**
 * Capítulos IV (Pessoas) e V (Bens): só existem quando há itens.
 * Só entram as pessoas que o autor escolheu incluir (`inBook`).
 */
export function buildExtraBookSections(people, bens) {
  const extra = [];
  const included = people.filter((p) => p.inBook);
  if (included.length) {
    extra.push({
      id: 'cap-4',
      numeral: 'IV',
      title: 'Pessoas que marcaram a minha vida',
      people: included.sort((a, b) => a.name.localeCompare(b.name, 'pt')),
    });
  }
  if (bens.length) {
    extra.push({
      id: 'cap-5',
      numeral: 'V',
      title: 'Bens que marcaram a minha vida',
      bens: [...bens].sort((a, b) =>
        (a.acquisition_date || '9999').localeCompare(b.acquisition_date || '9999'),
      ),
    });
  }
  return extra;
}

/**
 * Secções para o Livro Web, só com texto. Leva apenas os capítulos escolhidos.
 * @param {object[]} chapters capítulos de buildBookSections e buildExtraBookSections
 * @param {string[]} chosen ids dos capítulos a publicar
 */
export function buildWebSections(chapters, chosen) {
  const paragraph = (text) => ({ type: 'paragraph', text });
  const heading = (text) => ({ type: 'heading', text });
  const paragraphs = (text) =>
    text
      .split(/\n+/)
      .filter((t) => t.trim())
      .map(paragraph);
  return chapters
    .filter((c) => chosen.includes(c.id))
    .map((c) => {
      const blocks = [
        ...(c.parts || []).flatMap((p) =>
          p.memories.flatMap((m) => [heading(m.title), ...paragraphs(m.narrative)]),
        ),
        ...(c.people || []).flatMap((p) => [
          heading(p.relation ? `${p.name} (${p.relation})` : p.name),
          ...paragraphs(p.notes),
        ]),
        ...(c.bens || []).flatMap((b) => [heading(b.label), ...paragraphs(b.description)]),
      ];
      return { id: c.id, title: `${c.numeral}. ${c.title}`, blocks };
    })
    .filter((s) => s.blocks.length);
}
