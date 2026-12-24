/** Linha do tempo: as cinco etapas e as memórias de cada uma. */
import { h, live } from '../ui/dom.js';
import { pageHead, memoryItem, linkButton } from '../ui/components.js';
import { STAGES } from '../core/constants.js';
import { memoriesForStage, emotionCounts } from '../core/memories.js';
import { ageAt, stageForAge } from '../core/dates.js';
import { joinList, plural } from '../core/text.js';
import { hashFor } from '../core/router.js';

export function render(ctx) {
  return h(
    'div',
    {},
    pageHead('Linha do tempo', 'As cinco etapas da tua vida e o que já contaste de cada uma.'),
    live(ctx, () => {
      const all = ctx.repo.all('memories');
      const current = stageForAge(ageAt(ctx.repo.profile().birthDate));
      return h(
        'ol.timeline',
        {},
        STAGES.map((stage) => {
          const memories = memoriesForStage(all, stage.id);
          const top = emotionCounts(memories).slice(0, 4);
          return h(
            'li',
            { class: stage === current ? 'here' : null },
            h('h2', {}, stage.name),
            h(
              'p.meta',
              {},
              h('span', {}, stage.range),
              h('span', {}, plural(memories.length, 'memória', 'memórias')),
              stage === current && h('strong', {}, 'Estás aqui'),
            ),
            top.length > 0 &&
              h('p', {}, `Sobretudo ${joinList(top.map((e) => e.name.toLowerCase()))}.`),
            memories.length > 0 &&
              h(
                'ul.memories',
                {},
                memories.slice(0, 3).map((m) => memoryItem(m, { showStage: false })),
              ),
            h(
              'div.actions',
              {},
              linkButton(
                'Contar uma memória desta etapa',
                'pergunta',
                { etapa: stage.id },
                'quiet',
              ),
              memories.length > 3 &&
                h('a', { href: hashFor('busca', { q: stage.name }) }, `Ver as ${memories.length}`),
            ),
          );
        }),
      );
    }),
  );
}
