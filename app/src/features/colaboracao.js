/** Colaboração: outras pessoas contribuem neste dispositivo e o principal aprova. */
import { h, live } from '../ui/dom.js';
import { pageHead, honesty, empty } from '../ui/components.js';
import { field, form, button } from '../ui/forms.js';
import { confirmAction, toast } from '../ui/feedback.js';
import { STAGES, stageById } from '../core/constants.js';
import {
  addContribution,
  decideContribution,
  contributionCounts,
  allowedStages,
} from '../core/collab.js';
import { uid } from '../core/text.js';
import { formatDate } from '../core/dates.js';
import { colaboracaoDistante } from './colaboracao-distante.js';

const STATUS = { pending: 'à espera de aprovação', approved: 'aprovado', rejected: 'rejeitado' };
const scopeName = (c) => (stageById(c.scope) ? stageById(c.scope).name : 'Todas as etapas');

function mainPanel(ctx) {
  const decide = async (collaborator, contribution, approve) => {
    const result = decideContribution(collaborator, contribution.id, approve);
    await ctx.repo.commit({
      put: [
        ['collaborators', result.collaborator],
        ...(result.memory ? [['memories', result.memory]] : []),
      ],
    });
    toast(approve ? 'Aprovado. Já faz parte do livro.' : 'Contributo rejeitado.');
  };
  return [
    live(ctx, () => {
      const pending = ctx.repo
        .all('collaborators')
        .flatMap((c) =>
          c.contributions.filter((x) => x.status === 'pending').map((x) => ({ c, x })),
        );
      return [
        h('h2', {}, `À espera da tua aprovação (${pending.length})`),
        pending.length
          ? h(
              'ul.records',
              {},
              pending.map(({ c, x }) =>
                h(
                  'li',
                  {},
                  h('h3', {}, x.title),
                  h('p.prewrap', {}, x.narrative),
                  h(
                    'p.meta',
                    {},
                    h('span', {}, `de ${c.name}`),
                    h('span', {}, stageById(x.stage).name),
                    x.period && h('span', {}, x.period),
                  ),
                  h(
                    'div.actions',
                    {},
                    button('Aprovar', () => decide(c, x, true), { kind: 'primary' }),
                    button('Rejeitar', () => decide(c, x, false)),
                  ),
                ),
              ),
            )
          : h('p', {}, 'Nada à espera. Só entra no livro o que aprovares.'),
      ];
    }),
    live(ctx, () => {
      const collaborators = ctx.repo.all('collaborators');
      return [
        h('h2', {}, 'Colaboradores'),
        collaborators.length
          ? h(
              'ul.records',
              {},
              collaborators.map((c) => {
                const counts = contributionCounts(c);
                return h(
                  'li',
                  {},
                  h('h3', {}, c.name),
                  h(
                    'p.meta',
                    {},
                    c.relation && h('span', {}, c.relation),
                    h('span', {}, scopeName(c)),
                    h('span', {}, `${counts.pending} pendentes`),
                    h('span', {}, `${counts.approved} aprovados`),
                  ),
                  button(
                    'Remover',
                    async () => {
                      const text =
                        'Os contributos por aprovar perdem-se. As memórias já aprovadas ficam no livro.';
                      if (await confirmAction(`Remover ${c.name}?`, text, 'Remover')) {
                        await ctx.repo.commit({ remove: [['collaborators', c.id]] });
                      }
                    },
                    { kind: 'small', 'aria-label': `Remover ${c.name}` },
                  ),
                );
              }),
            )
          : empty('Um irmão ou uma amiga lembram-se de coisas que tu esqueceste. Adiciona alguém.'),
      ];
    }),
    form(
      async (values, node) => {
        if (!values.name.trim()) throw new Error('Escreve o nome da pessoa.');
        await ctx.repo.commit({
          put: [
            [
              'collaborators',
              {
                id: uid('c'),
                name: values.name.trim(),
                relation: values.relation.trim(),
                scope: values.scope,
                createdAt: new Date().toISOString(),
                contributions: [],
              },
            ],
          ],
        });
        node.reset();
        toast('Colaborador adicionado.');
      },
      { class: 'sheet', submit: 'Adicionar colaborador' },
      h('h2', {}, 'Adicionar uma pessoa'),
      h(
        'div.columns',
        {},
        field('Nome', { name: 'name', required: true, maxlength: 120 }),
        field('Relação', { name: 'relation', maxlength: 80, hint: 'Irmã, colega de escola…' }),
        field('Pode escrever sobre', {
          name: 'scope',
          as: 'select',
          required: true,
          options: [['', 'Todas as etapas'], ...STAGES.map((s) => [s.id, s.name])],
        }),
      ),
    ),
  ];
}

function collaboratorPanel(ctx) {
  let activeId = '';
  const panel = live(ctx, () => {
    const all = ctx.repo.all('collaborators');
    if (!all.length)
      return empty('Primeiro, o autor do livro tem de te adicionar no separador Principal.');
    const active = all.find((c) => c.id === activeId);
    return [
      field('Quem está a escrever', {
        as: 'select',
        required: true,
        value: activeId,
        'data-key': 'who',
        options: [['', 'Escolhe o teu nome'], ...all.map((c) => [c.id, c.name])],
        onchange: (e) => {
          activeId = e.target.value;
          drawForm();
          panel.refresh();
        },
      }),
      active &&
        active.contributions.length > 0 && [
          h('h2', {}, 'O que já enviaste'),
          h(
            'ul.records',
            {},
            [...active.contributions]
              .reverse()
              .map((x) =>
                h(
                  'li',
                  {},
                  h('h3', {}, x.title),
                  h(
                    'p.meta',
                    {},
                    h('span', {}, formatDate(x.submittedAt)),
                    h('span', {}, STATUS[x.status]),
                  ),
                ),
              ),
          ),
        ],
    ];
  });
  const formArea = h('div');
  function drawForm() {
    const active = ctx.repo.get('collaborators', activeId);
    formArea.replaceChildren(
      ...(active
        ? [
            form(
              async (values, node) => {
                const current = ctx.repo.get('collaborators', activeId);
                if (!current) throw new Error('Este colaborador foi removido.');
                await ctx.repo.commit({
                  put: [['collaborators', addContribution(current, values)]],
                });
                node.reset();
                toast('Enviado para aprovação.');
              },
              { class: 'sheet', submit: 'Enviar para aprovação' },
              h('h2', {}, `O que recorda ${active.name}`),
              field('Título', { name: 'title', required: true, maxlength: 160 }),
              field('O que aconteceu', {
                name: 'narrative',
                as: 'textarea',
                rows: 7,
                required: true,
                maxlength: 100000,
              }),
              h(
                'div.columns',
                {},
                field('Etapa', {
                  name: 'stage',
                  as: 'select',
                  required: true,
                  options: allowedStages(active).map((s) => [s.id, s.name]),
                }),
                field('Período', { name: 'period', maxlength: 80, hint: 'Verão de 1984' }),
                field('Pessoas', { name: 'people', maxlength: 500 }),
              ),
            ),
          ]
        : []),
    );
  }
  return [panel, formArea];
}

export function render(ctx) {
  const tabs = [
    { id: 'principal', label: 'Principal', build: mainPanel },
    { id: 'colaborador', label: 'Colaborador', build: collaboratorPanel },
  ];
  const panels = tabs.map((t, i) =>
    h(
      'div',
      { role: 'tabpanel', id: `panel-${t.id}`, 'aria-labelledby': `tab-${t.id}`, hidden: i > 0 },
      ...t.build(ctx),
    ),
  );
  const select = (index, focus) => {
    buttons.forEach((b, i) => {
      b.setAttribute('aria-selected', String(i === index));
      b.tabIndex = i === index ? 0 : -1;
      panels[i].hidden = i !== index;
    });
    if (focus) buttons[index].focus();
  };
  const buttons = tabs.map((t, i) =>
    h(
      'button',
      {
        type: 'button',
        role: 'tab',
        id: `tab-${t.id}`,
        'aria-controls': `panel-${t.id}`,
        onclick: () => select(i),
        onkeydown: (e) => {
          if (['ArrowLeft', 'ArrowRight'].includes(e.key)) select(1 - i, true);
        },
      },
      t.label,
    ),
  );
  select(0);
  return h(
    'div',
    {},
    pageHead(
      'Colaboração',
      'Outras pessoas acrescentam o que recordam. Tu decides o que entra no livro.',
    ),
    colaboracaoDistante(ctx),
    h('h2', {}, 'Neste dispositivo'),
    h('div.tabs', { role: 'tablist', 'aria-label': 'Papel' }, buttons),
    panels,
    honesty(
      'Neste dispositivo, os colaboradores escrevem contigo, sem contas próprias. Para quem está longe, usa o link acima.',
    ),
  );
}
