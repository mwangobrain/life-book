/** Início: a régua da vida, números e memórias recentes. */
import { h, live } from '../ui/dom.js';
import { linkButton, memoryItem, empty } from '../ui/components.js';
import { STAGES } from '../core/constants.js';
import { lifeStats } from '../core/memories.js';
import { ageAt, stageForAge, zodiacFor } from '../core/dates.js';
import { byDateDesc, plural } from '../core/text.js';
import { hashFor } from '../core/router.js';

/** Régua proporcional às idades, com uma marca por memória e a posição de hoje. */
function lifeRuler(memories, age) {
  const end = Math.max(90, age + 5);
  return h(
    'nav.ruler',
    { 'aria-label': 'Memórias por etapa da vida' },
    STAGES.map((stage, i) => {
      const to = i + 1 < STAGES.length ? STAGES[i + 1].from : end;
      const count = memories.filter((m) => m.stage === stage.id).length;
      const here = age >= stage.from && age < to;
      return h(
        'a',
        {
          href: hashFor('pergunta', { etapa: stage.id }),
          class: here ? 'here' : null,
          style: { '--span': String(to - stage.from) },
        },
        h('span.name', {}, stage.name),
        h('span.count', {}, plural(count, 'memória', 'memórias')),
        h(
          'span.ticks',
          { 'aria-hidden': 'true' },
          Array.from({ length: Math.min(count, 40) }, () => h('i')),
        ),
        here &&
          h(
            'span.now',
            { style: { '--at': `${((age - stage.from) / (to - stage.from)) * 100}%` } },
            h('b', {}, `Hoje, ${age}`),
          ),
      );
    }),
  );
}

export function render(ctx) {
  return live(ctx, () => {
    const profile = ctx.repo.profile();
    const memories = ctx.repo.all('memories').sort(byDateDesc);
    const age = ageAt(profile.birthDate) || 0;
    const zodiac = profile.zodiacEnabled && zodiacFor(profile.birthDate);
    const stats = lifeStats(memories, age);
    const facts = [
      plural(age, 'ano', 'anos'),
      stageForAge(age).name,
      profile.maritalStatus,
      zodiac && `${zodiac.symbol}\uFE0E ${zodiac.name}`,
    ].filter(Boolean);
    return [
      h(
        'header.hero',
        {},
        h('p.lead', {}, 'O livro da vida de'),
        h('h1', { tabindex: '-1' }, profile.fullName),
        h(
          'ul.facts',
          {},
          facts.map((f) => h('li', {}, f)),
        ),
        h(
          'div.actions',
          {},
          linkButton('Contar uma memória', 'pergunta'),
          linkButton('Ver linha do tempo', 'linha-do-tempo', {}, 'quiet'),
        ),
      ),
      lifeRuler(memories, age),
      h(
        'dl.stats',
        {},
        [
          [stats.memories, stats.memories === 1 ? 'memória escrita' : 'memórias escritas'],
          [stats.emotions, stats.emotions === 1 ? 'emoção sentida' : 'emoções sentidas'],
          [`${stats.stages} de 5`, 'etapas com memórias'],
          [stats.years, stats.years === 1 ? 'ano vivido' : 'anos vividos'],
        ].map(([value, label]) => h('div', {}, h('dt', {}, label), h('dd', {}, value))),
      ),
      memories.length
        ? h(
            'section',
            {},
            h('h2', {}, 'Escritas há pouco'),
            h(
              'ul.memories',
              {},
              memories.slice(0, 4).map((m) => memoryItem(m)),
            ),
          )
        : h(
            'section',
            {},
            h('h2', {}, 'Por onde começar?'),
            empty(
              'Não precisas de começar pelo princípio. Escolhe uma pergunta que te faça sorrir e escreve três frases.',
              linkButton('Escolher uma pergunta', 'pergunta', {}, 'quiet'),
            ),
          ),
    ];
  });
}
