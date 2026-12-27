/**
 * Início: a régua da vida, números e as memórias escritas há pouco.
 *
 * As memórias recentes seguem a linguagem das prateleiras: a última em capa grande, com
 * o princípio da narrativa, e as anteriores na estante. A capa é a mesma peça da linha
 * do tempo e da busca, por isso a fotografia e a cor da etapa vêm sempre iguais.
 */
import { h } from '../ui/dom.js';
import { linkButton, empty } from '../ui/components.js';
import { memoryCover, loadCoverPhotos } from '../ui/memory-cover.js';
import { STAGES } from '../core/constants.js';
import { lifeStats, quandoAconteceu } from '../core/memories.js';
import { ageAt, stageForAge, zodiacFor } from '../core/dates.js';
import { byDateDesc, excerpt, plural } from '../core/text.js';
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

/** Quantas capas entram na estante do Início, além da que está em destaque. */
const NA_ESTANTE = 6;

/** A última memória em capa grande, com o princípio da narrativa ao lado. */
function emDestaque(memoria) {
  const etapa = STAGES.find((e) => e.id === memoria.stage) || STAGES[0];
  const quando = quandoAconteceu(memoria);
  return h(
    'div.destaque',
    {},
    h('div.destaque__capa', {}, memoryCover(memoria, { etapa })),
    h(
      'div.destaque__texto',
      {},
      h('p.destaque__olho', {}, h('span', {}, etapa.name), quando && h('span', {}, quando)),
      h('h3', {}, h('a', { href: hashFor('busca', { memoria: memoria.id }) }, memoria.title)),
      h('p.destaque__trecho', {}, excerpt(memoria.narrative, 220)),
      linkButton('Reler a memória', 'busca', { memoria: memoria.id }, 'quiet'),
    ),
  );
}

export function render(ctx) {
  const area = h('div.inicio');
  /** Endereços das fotografias das capas, libertados a cada pintura e ao sair. */
  let urls = [];

  const esquecerImagens = () => {
    urls.forEach((url) => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        /* já libertado */
      }
    });
    urls = [];
  };

  function bloco() {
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
    const ultimas = memories.slice(0, NA_ESTANTE + 1);
    const resto = ultimas.slice(1);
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
            'section.escritas',
            {},
            h('h2', {}, 'Escritas há pouco'),
            emDestaque(ultimas[0]),
            resto.length > 0 &&
              h(
                'div.estante.estante--memorias',
                {},
                h(
                  'ul.estante__prateleira',
                  {},
                  resto.map((memoria) =>
                    h(
                      'li.estante-livro.estante-memoria',
                      {},
                      memoryCover(memoria, {
                        etapa: STAGES.find((e) => e.id === memoria.stage) || STAGES[0],
                      }),
                      h('span.estante-livro__tabua', { 'aria-hidden': 'true' }),
                    ),
                  ),
                ),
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
  }

  const pintar = () => {
    esquecerImagens();
    area.replaceChildren(...bloco().flat(Infinity).filter(Boolean));
    loadCoverPhotos(ctx, area, urls);
  };

  ctx.onLeave(ctx.repo.subscribe(pintar));
  ctx.onLeave(esquecerImagens);
  pintar();
  return area;
}
