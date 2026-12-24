/** Pessoas que marcaram a vida do autor. */
import { h, live } from '../ui/dom.js';
import { pageHead, honesty, empty } from '../ui/components.js';
import { field, form, choices, checkbox, button } from '../ui/forms.js';
import { confirmAction, toast } from '../ui/feedback.js';
import { PERSON_STATUS } from '../core/constants.js';
import { linkedMemoriesForPerson } from '../core/memories.js';
import { formatDate, today } from '../core/dates.js';
import { plural, uid } from '../core/text.js';
import { hashFor, navigate } from '../core/router.js';

function personForm(ctx, editing) {
  const start = editing || { status: 'vivo' };
  const death = field('Data de falecimento', {
    name: 'death_date',
    type: 'date',
    max: today(),
    value: start.death_date,
  });
  const consent = h('span');
  const adapt = (status) => {
    death.hidden = status !== 'falecido';
    consent.textContent =
      status === 'falecido'
        ? 'Quero que esta pessoa, já falecida, apareça no Livro'
        : 'Mostrar esta pessoa no Livro';
  };
  const include = checkbox('', { name: 'inBook', checked: start.inBook });
  include.lastElementChild.replaceWith(consent);
  adapt(start.status);
  return form(
    async (values, node) => {
      if (!values.name.trim()) throw new Error('Escreve o nome da pessoa.');
      const death_date = values.status === 'falecido' ? values.death_date : '';
      if (death_date && values.birth_date && death_date < values.birth_date) {
        throw new Error('A data de falecimento é anterior à de nascimento.');
      }
      await ctx.repo.commit({
        put: [
          [
            'people',
            {
              id: uid('p'),
              createdAt: new Date().toISOString(),
              ...editing,
              ...values,
              name: values.name.trim(),
              death_date,
              inBook: Boolean(values.inBook),
            },
          ],
        ],
      });
      toast(editing ? 'Pessoa atualizada.' : 'Pessoa adicionada.');
      if (editing) navigate('pessoas');
      else {
        node.reset();
        adapt('vivo');
      }
    },
    {
      class: 'sheet',
      submit: editing ? 'Guardar alterações' : 'Adicionar pessoa',
      secondary: editing ? [h('a.btn', { href: hashFor('pessoas') }, 'Cancelar')] : [],
    },
    h('h2', {}, editing ? `Editar ${editing.name}` : 'Adicionar uma pessoa'),
    choices('Estado', {
      name: 'status',
      options: Object.entries(PERSON_STATUS),
      selected: [start.status],
      onchange: (e) => adapt(e.target.value),
    }),
    h(
      'div.columns',
      {},
      field('Nome', { name: 'name', required: true, maxlength: 120, value: start.name }),
      field('Relação', {
        name: 'relation',
        maxlength: 80,
        value: start.relation,
        hint: 'Avó, melhor amigo…',
      }),
      field('Data de nascimento', {
        name: 'birth_date',
        type: 'date',
        max: today(),
        value: start.birth_date,
      }),
      death,
    ),
    field('O que esta pessoa foi para ti', {
      name: 'notes',
      as: 'textarea',
      rows: 4,
      maxlength: 50000,
      value: start.notes,
    }),
    include,
  );
}

export function render(ctx, params) {
  const editing = params.get('editar') && ctx.repo.get('people', params.get('editar'));
  let filter = 'todos';
  const list = live(ctx, () => {
    const all = ctx.repo.all('people');
    const memories = ctx.repo.all('memories');
    const shown = all
      .filter((p) => filter === 'todos' || p.status === filter)
      .sort((a, b) => a.name.localeCompare(b.name, 'pt'));
    if (!all.length) return empty('Ainda não adicionaste ninguém. Quem te vem primeiro à cabeça?');
    if (!shown.length) return h('p', {}, 'Ninguém nesta lista.');
    return h(
      'ul.records',
      {},
      shown.map((p) => {
        const linked = linkedMemoriesForPerson(memories, p).length;
        return h(
          'li',
          {},
          h('h3', {}, p.name),
          h(
            'p.meta',
            {},
            p.relation && h('span', {}, p.relation),
            h('span', {}, PERSON_STATUS[p.status]),
            p.birth_date && h('span', {}, `nasceu a ${formatDate(p.birth_date)}`),
            p.death_date && h('span', {}, `partiu a ${formatDate(p.death_date)}`),
            h('span', {}, p.inBook ? 'aparece no Livro' : 'fora do Livro'),
          ),
          p.notes && h('p.prewrap', {}, p.notes),
          h(
            'div.actions',
            {},
            linked > 0 &&
              h(
                'a',
                { href: hashFor('busca', { q: p.name }) },
                plural(linked, 'memória ligada', 'memórias ligadas'),
              ),
            h(
              'a.btn.small',
              { href: hashFor('pessoas', { editar: p.id }), 'aria-label': `Editar ${p.name}` },
              'Editar',
            ),
            button(
              'Apagar',
              async () => {
                const text = 'As memórias em que aparece não são apagadas.';
                if (await confirmAction(`Apagar ${p.name}?`, text, 'Apagar')) {
                  await ctx.repo.commit({ remove: [['people', p.id]] });
                }
              },
              { kind: 'small', 'aria-label': `Apagar ${p.name}` },
            ),
          ),
        );
      }),
    );
  });
  return h(
    'div',
    {},
    pageHead('Pessoas', 'Quem te fez, quem te acompanhou, quem chegou agora.'),
    personForm(ctx, editing),
    choices('Mostrar', {
      name: 'filter',
      options: [
        ['todos', 'Todas'],
        ['vivo', 'Vivas'],
        ['falecido', 'Falecidas'],
        ['recem-nascido', 'Recém-nascidas'],
      ],
      selected: ['todos'],
      onchange: (e) => {
        filter = e.target.value;
        list.refresh();
      },
    }),
    list,
    honesty('Ninguém entra no Livro sem que o escolhas, e a escolha faz-se pessoa a pessoa.'),
  );
}
