/** O Livro: capa, capítulos, impressão e publicação. */
import { h, live, paragraphs } from '../ui/dom.js';
import { linkButton } from '../ui/components.js';
import { button } from '../ui/forms.js';
import { storedImage } from '../ui/images.js';
import { buildBookSections, buildExtraBookSections } from '../core/book.js';
import { BEM_CATEGORIES } from '../core/constants.js';
import { formatDate, parseDay } from '../core/dates.js';
import { quandoAconteceu, ordemDaMemoria } from '../core/memories.js';
import { webBook } from './livro-web.js';

/** Todos os capítulos com conteúdo, pela ordem do livro. */
export const chaptersOf = (repo) => [
  ...buildBookSections(repo.all('memories')).filter((c) => c.parts.length),
  ...buildExtraBookSections(repo.all('people'), repo.all('bens')),
];

function memoryEntry(ctx, memory) {
  const by = memory.collaboratorId && ctx.repo.get('collaborators', memory.collaboratorId);
  const quando = quandoAconteceu(memory);
  const nota = [memory.place, by && `contado por ${by.name}`].filter(Boolean).join(' · ');
  const foto = storedImage(ctx, memory.imageId, `Fotografia de “${memory.title}”`, {
    className: 'entry-photo',
    legenda: memory.place || '',
  });
  return h(
    `article.entry${foto ? '.com-foto' : ''}`,
    {},
    h(
      'header.entry-head',
      {},
      quando && h('p.kicker', {}, quando),
      h('h4.entry-title', {}, memory.title),
    ),
    h(
      'div.entry-body',
      {},
      h(
        'div.entry-text',
        {},
        memory.question && h('blockquote.entry-question', {}, memory.question),
        paragraphs(memory.narrative),
        nota && h('p.entry-note', {}, nota),
      ),
      foto,
    ),
  );
}

function personEntry(person) {
  const dates = [
    person.birth_date && `nasceu a ${formatDate(person.birth_date)}`,
    person.death_date && `partiu a ${formatDate(person.death_date)}`,
  ].filter(Boolean);
  return h(
    'article.entry',
    {},
    h('header.entry-head', {}, h('h3.entry-title', {}, person.name)),
    h(
      'div.entry-body',
      {},
      h(
        'div.entry-text',
        {},
        h('p.kicker', {}, [person.relation, ...dates].filter(Boolean).join(' · ')),
        paragraphs(person.notes),
      ),
    ),
  );
}

function bemEntry(ctx, bem) {
  return h(
    'article.entry',
    {},
    h('header.entry-head', {}, h('h3.entry-title', {}, bem.label)),
    h(
      'div.entry-body',
      {},
      h(
        'div.entry-text',
        {},
        h(
          'p.kicker',
          {},
          [
            BEM_CATEGORIES[bem.category],
            bem.acquisition_date && `desde ${formatDate(bem.acquisition_date)}`,
            bem.is_first && 'o primeiro',
            bem.is_peak && 'um ponto alto',
          ]
            .filter(Boolean)
            .join(' · '),
        ),
        paragraphs(bem.description),
      ),
      storedImage(ctx, bem.imageId, `Fotografia de ${bem.label}`, {
        className: 'entry-photo',
      }),
    ),
  );
}

function chapter(ctx, c) {
  const conta =
    (c.parts || []).reduce((n, p) => n + p.memories.length, 0) +
    (c.people || []).length +
    (c.bens || []).length;
  const etapas = (c.parts || []).map((p) => p.stage.name.toLowerCase());
  const alcance = etapas.length
    ? `${etapas.join(' e ')} · ${conta} ${conta === 1 ? 'texto' : 'textos'}`
    : `${conta} ${conta === 1 ? 'texto' : 'textos'}`;
  return h(
    'section.chapter',
    { 'aria-labelledby': c.id },
    h(
      'header.chapter-head',
      {},
      h('p.numeral-big', { 'aria-hidden': 'true' }, c.numeral),
      h(
        'div',
        {},
        h('p.kicker', {}, 'Capítulo'),
        h('h2', { id: c.id }, c.title),
        h('p.chapter-lead', {}, alcance),
      ),
    ),
    (c.parts || []).map((part) => [
      h('h3.stage-kicker', {}, part.stage.name),
      part.memories.map((m) => memoryEntry(ctx, m)),
    ]),
    (c.people || []).map(personEntry),
    (c.bens || []).map((b) => bemEntry(ctx, b)),
  );
}

const GUIDE = [
  [
    'Imprimir',
    'Usa “Imprimir ou guardar em PDF” e escolhe papel A4 ou A5. Uma gráfica local encaderna a partir desse PDF.',
  ],
  [
    'Partilhar na web',
    'Com uma conta ligada, publicas os capítulos que escolheres e dás uma credencial com prazo a cada pessoa.',
  ],
  [
    'Proteger a autoria',
    'O texto é teu desde que o escreves. O registo de direitos de autor faz-se na entidade do teu país.',
  ],
  [
    'Arquivar',
    'Guarda uma cópia de segurança fora deste computador. Em “Os meus dados” exportas tudo num ficheiro.',
  ],
  [
    'Pedir licença a quem aparece',
    'Antes de mostrares o livro fora da família, fala com as pessoas vivas de quem contas histórias.',
  ],
];

export function render(ctx) {
  return h(
    'div',
    {},
    live(ctx, () => {
      const profile = ctx.repo.profile();
      const chapters = chaptersOf(ctx.repo);
      const born = parseDay(profile.birthDate);
      const memories = ctx.repo.all('memories');
      const anos = memories
        .map((m) => parseDay(m.happenedAt))
        .filter(Boolean)
        .map((d) => d.getFullYear())
        .sort((a, b) => a - b);
      // Capa: a fotografia mais antiga que houver — a cara do começo da história.
      const capa = [...memories]
        .filter((m) => m.imageId)
        .sort((a, b) => ordemDaMemoria(a).localeCompare(ordemDaMemoria(b)))[0];
      const ate = new Date().getFullYear();
      const contagem = [
        born && `desde ${born.getFullYear()}`,
        `${chapters.length} ${chapters.length === 1 ? 'capítulo' : 'capítulos'}`,
        `${memories.length} ${memories.length === 1 ? 'memória' : 'memórias'}`,
      ]
        .filter(Boolean)
        .join(' · ');
      return h(
        'article.book',
        {},
        h(
          'header.cover',
          {},
          h('p.masthead', {}, h('span', {}, 'O Livro Vivo'), h('span', {}, 'Memórias')),
          capa &&
            storedImage(ctx, capa.imageId, `Fotografia de “${capa.title}”`, {
              className: 'cover-photo',
            }),
          h(
            'div.cover-title',
            {},
            h('p.kicker', {}, 'A história de'),
            h('h1', { tabindex: '-1' }, profile.fullName),
            h('p.cover-meta', {}, contagem),
            h(
              'div.actions.no-print',
              {},
              chapters.length > 0 &&
                button('Imprimir ou guardar em PDF', () => window.print(), { kind: 'primary' }),
            ),
          ),
        ),
        chapters.length
          ? [
              h(
                'nav.contents',
                { 'aria-label': 'Capítulos' },
                h('p.kicker', {}, 'Neste número'),
                h(
                  'ol',
                  {},
                  chapters.map((c) =>
                    h(
                      'li',
                      {},
                      h('span.num', { 'aria-hidden': 'true' }, c.numeral),
                      h(
                        'button.link',
                        {
                          type: 'button',
                          onclick: () => document.getElementById(c.id).scrollIntoView(),
                        },
                        c.title,
                      ),
                    ),
                  ),
                ),
              ),
              chapters.map((c) => chapter(ctx, c)),
              h(
                'footer.colophon',
                {},
                h('p', {}, 'Composto com O Livro Vivo'),
                h(
                  'p',
                  {},
                  [
                    anos.length
                      ? `Memórias de ${anos[0]}${
                          anos[0] === anos[anos.length - 1] ? '' : ` a ${anos[anos.length - 1]}`
                        }`
                      : `Compilado em ${ate}`,
                    'feito a partir das memórias, pessoas e bens que guardaste',
                  ].join(' · '),
                ),
              ),
            ]
          : h(
              'div.empty',
              {},
              h(
                'p',
                {},
                'O livro está em branco. Cada memória que guardares entra no capítulo certo.',
              ),
              linkButton('Escrever a primeira', 'pergunta'),
            ),
      );
    }),
    h(
      'section.no-print',
      {},
      h(
        'p',
        {},
        'Para um livro escrito a partir das tuas memórias, pessoas, bens e Vida Digital, ',
        linkButton('abre a Biblioteca', 'biblioteca'),
        '.',
      ),
      h('h2', {}, 'Guia de publicação'),
      h(
        'dl.guide',
        {},
        GUIDE.map(([t, d]) => h('div', {}, h('dt', {}, t), h('dd', {}, d))),
      ),
    ),
    webBook(ctx),
  );
}
