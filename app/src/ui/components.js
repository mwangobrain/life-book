/** Peças partilhadas entre módulos. */
import { h } from './dom.js';
import { stageById, emotionById } from '../core/constants.js';
import { excerpt } from '../core/text.js';
import { formatDate } from '../core/dates.js';
import { quandoAconteceu } from '../core/memories.js';
import { hashFor } from '../core/router.js';

/** Cabeçalho de página: título e uma frase. */
export const pageHead = (title, lead) =>
  h('header.page-head', {}, h('h1', { tabindex: '-1' }, title), lead && h('p.lead', {}, lead));

/** Nota sobre o que o módulo não faz. */
export const honesty = (...text) => h('aside.honesty', {}, h('p', {}, ...text));

export const empty = (text, action) => h('div.empty', {}, h('p', {}, text), action);

export const linkButton = (label, route, params, kind = 'primary') =>
  h(`a.btn.${kind}`, { href: hashFor(route, params) }, label);

/** Resumo clicável de uma memória. */
export function memoryItem(memory, { showStage = true, level = 'h3' } = {}) {
  const emotions = memory.emotions.map((id) => emotionById(id).name).join(', ');
  return h(
    'li.memory-item',
    {},
    h(level, {}, h('a', { href: hashFor('busca', { memoria: memory.id }) }, memory.title)),
    h('p', {}, excerpt(memory.narrative, 140)),
    h(
      'p.meta',
      {},
      showStage && h('span', {}, stageById(memory.stage).name),
      emotions && h('span', {}, emotions),
      quandoAconteceu(memory)
        ? h('span', {}, quandoAconteceu(memory))
        : h('span', {}, `escrita a ${formatDate(memory.date)}`),
      memory.source === 'colaboracao' && h('span', {}, 'de um colaborador'),
      memory.source && memory.source !== 'colaboracao' && h('span', {}, 'a partir de uma fonte'),
    ),
  );
}

/** Lista de barras com valores legíveis. @param {{name: string, count: number}[]} rows */
export function bars(rows) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return h(
    'ul.bars',
    {},
    rows.map((r) =>
      h(
        'li',
        {},
        h('span', {}, r.name),
        h(
          'span.bar',
          { 'aria-hidden': 'true' },
          h('i', { style: { width: `${(r.count / max) * 100}%` } }),
        ),
        h('span.num', {}, r.count),
      ),
    ),
  );
}
