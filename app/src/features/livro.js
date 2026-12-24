/** O Livro: capa, capítulos, impressão e publicação. */
import { h, live, paragraphs } from '../ui/dom.js';
import { linkButton } from '../ui/components.js';
import { button } from '../ui/forms.js';
import { storedImage } from '../ui/images.js';
import { buildBookSections, buildExtraBookSections } from '../core/book.js';
import { BEM_CATEGORIES } from '../core/constants.js';
import { formatDate, parseDay } from '../core/dates.js';
import { webBook } from './livro-web.js';

/** Todos os capítulos com conteúdo, pela ordem do livro. */
export const chaptersOf = (repo) => [
  ...buildBookSections(repo.all('memories')).filter((c) => c.parts.length),
  ...buildExtraBookSections(repo.all('people'), repo.all('bens')),
];

function memoryEntry(ctx, memory) {
  const by = memory.collaboratorId && ctx.repo.get('collaborators', memory.collaboratorId);
  return h(
    'article.entry',
    {},
    h('h4.entry-title', {}, memory.title),
    memory.question && h('p.entry-question', {}, memory.question),
    paragraphs(memory.narrative),
    storedImage(ctx, memory.imageId, `Fotografia de “${memory.title}”`),
    (memory.place || by) &&
      h(
        'p.entry-note',
        {},
        [memory.place, by && `contado por ${by.name}`].filter(Boolean).join(', '),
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
    h('h3.entry-title', {}, person.name),
    h('p.entry-note', {}, [person.relation, ...dates].filter(Boolean).join(', ')),
    paragraphs(person.notes),
  );
}

function bemEntry(ctx, bem) {
  return h(
    'article.entry',
    {},
    h('h3.entry-title', {}, bem.label),
    h(
      'p.entry-note',
      {},
      [
        BEM_CATEGORIES[bem.category],
        bem.acquisition_date && `desde ${formatDate(bem.acquisition_date)}`,
        bem.is_first && 'o primeiro',
        bem.is_peak && 'um ponto alto',
      ]
        .filter(Boolean)
        .join(', '),
    ),
    paragraphs(bem.description),
    storedImage(ctx, bem.imageId, `Fotografia de ${bem.label}`),
  );
}

function chapter(ctx, c) {
  return h(
    'section.chapter',
    { 'aria-labelledby': c.id },
    h(
      'header',
      {},
      h('p.numeral', { 'aria-hidden': 'true' }, c.numeral),
      h('h2', { id: c.id }, c.title),
    ),
    (c.parts || []).map((part) => [
      h('h3', {}, part.stage.name),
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
      return h(
        'article.book',
        {},
        h(
          'header.cover',
          {},
          h('p', {}, 'O Livro Vivo de'),
          h('h1', { tabindex: '-1' }, profile.fullName),
          born && h('p', {}, `Uma história que começa em ${born.getFullYear()}`),
          h(
            'div.actions.no-print',
            {},
            chapters.length > 0 &&
              button('Imprimir ou guardar em PDF', () => window.print(), { kind: 'primary' }),
          ),
        ),
        chapters.length
          ? [
              h(
                'nav.contents',
                { 'aria-label': 'Capítulos' },
                h(
                  'ol',
                  {},
                  chapters.map((c) =>
                    h(
                      'li',
                      {},
                      h('span', { 'aria-hidden': 'true' }, c.numeral),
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
