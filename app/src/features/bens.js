/** Bens materiais com história. */
import { h, live } from '../ui/dom.js';
import { pageHead, honesty, empty } from '../ui/components.js';
import { field, form, choices, checkbox, button } from '../ui/forms.js';
import { confirmAction, toast } from '../ui/feedback.js';
import { photoFrom, storedImage } from '../ui/images.js';
import { BEM_CATEGORIES, BEM_STATUS } from '../core/constants.js';
import { linkedMemoriesForBem } from '../core/memories.js';
import { formatDate, today } from '../core/dates.js';
import { plural, uid } from '../core/text.js';
import { hashFor, navigate } from '../core/router.js';

function bemForm(ctx, editing) {
  const start = editing || {};
  return form(
    async (values, node) => {
      if (!values.label.trim()) throw new Error('Dá um nome ao bem.');
      const { photo: file, removePhoto, ...rest } = values;
      const photo = await photoFrom(file);
      const oldImage = start.imageId || '';
      const imageId = photo ? uid('img') : removePhoto ? '' : oldImage;
      await ctx.repo.commit({
        put: [
          [
            'bens',
            {
              id: uid('b'),
              createdAt: new Date().toISOString(),
              ...editing,
              ...rest,
              label: values.label.trim(),
              is_first: Boolean(values.is_first),
              is_peak: Boolean(values.is_peak),
              imageId,
            },
          ],
        ],
        putBlobs: photo ? [{ id: imageId, blob: photo }] : [],
        removeBlobs: oldImage && oldImage !== imageId ? [oldImage] : [],
      });
      toast(editing ? 'Bem atualizado.' : 'Bem adicionado.');
      if (editing) navigate('bens');
      else node.reset();
    },
    {
      class: 'sheet',
      submit: editing ? 'Guardar alterações' : 'Adicionar bem',
      secondary: editing ? [h('a.btn', { href: hashFor('bens') }, 'Cancelar')] : [],
    },
    h('h2', {}, editing ? `Editar ${editing.label}` : 'Adicionar um bem'),
    h(
      'div.columns',
      {},
      field('O que é', {
        name: 'label',
        required: true,
        maxlength: 160,
        value: start.label,
        hint: 'Primeira bicicleta',
      }),
      field('Categoria', {
        name: 'category',
        as: 'select',
        required: true,
        options: Object.entries(BEM_CATEGORIES),
        value: start.category || 'outros',
      }),
      field('Data de aquisição', {
        name: 'acquisition_date',
        type: 'date',
        max: today(),
        value: start.acquisition_date,
      }),
      field('Valor aproximado', {
        name: 'value_est',
        maxlength: 60,
        value: start.value_est,
        hint: 'Com a moeda: 5 000 Kz. Não aparece no Livro.',
      }),
      field('Onde está hoje', {
        name: 'status',
        as: 'select',
        required: true,
        options: Object.entries(BEM_STATUS),
        value: start.status || 'em_uso',
      }),
      field('Fotografia', { name: 'photo', type: 'file', accept: 'image/*' }),
    ),
    field('A história deste bem', {
      name: 'description',
      as: 'textarea',
      rows: 4,
      maxlength: 50000,
      value: start.description,
    }),
    checkbox('Foi o primeiro (primeiro carro, primeira casa…)', {
      name: 'is_first',
      checked: start.is_first,
    }),
    checkbox('Foi um ponto alto da minha vida', { name: 'is_peak', checked: start.is_peak }),
    start.imageId && checkbox('Remover a fotografia', { name: 'removePhoto' }),
  );
}

const FILTERS = {
  todos: () => true,
  firsts: (b) => b.is_first,
  peaks: (b) => b.is_peak,
};

export function render(ctx, params) {
  const editing = params.get('editar') && ctx.repo.get('bens', params.get('editar'));
  let filter = 'todos';
  const list = live(ctx, () => {
    const all = ctx.repo.all('bens');
    const memories = ctx.repo.all('memories');
    const shown = all.filter(FILTERS[filter] || ((b) => b.category === filter));
    if (!all.length) return empty('Ainda não há bens. Que objeto salvavas de um incêndio?');
    if (!shown.length) return h('p', {}, 'Nada nesta lista.');
    return h(
      'ul.records',
      {},
      shown.map((b) => {
        const linked = linkedMemoriesForBem(memories, b).length;
        return h(
          'li.with-thumb',
          {},
          storedImage(ctx, b.imageId, `Fotografia de ${b.label}`),
          h(
            'div',
            {},
            h('h3', {}, b.label),
            h(
              'p.meta',
              {},
              h('span', {}, BEM_CATEGORIES[b.category]),
              h('span', {}, BEM_STATUS[b.status]),
              b.acquisition_date && h('span', {}, `desde ${formatDate(b.acquisition_date)}`),
              b.value_est && h('span', {}, b.value_est),
              b.is_first && h('span', {}, 'o primeiro'),
              b.is_peak && h('span', {}, 'ponto alto'),
            ),
            b.description && h('p.prewrap', {}, b.description),
            h(
              'div.actions',
              {},
              linked > 0 &&
                h(
                  'a',
                  { href: hashFor('busca', { q: b.label }) },
                  plural(linked, 'memória ligada', 'memórias ligadas'),
                ),
              h(
                'a.btn.small',
                { href: hashFor('bens', { editar: b.id }), 'aria-label': `Editar ${b.label}` },
                'Editar',
              ),
              button(
                'Apagar',
                async () => {
                  const text = 'As memórias em que aparece não são apagadas.';
                  if (await confirmAction(`Apagar “${b.label}”?`, text, 'Apagar')) {
                    await ctx.repo.commit({ remove: [['bens', b.id]], removeBlobs: [b.imageId] });
                  }
                },
                { kind: 'small', 'aria-label': `Apagar ${b.label}` },
              ),
            ),
          ),
        );
      }),
    );
  });
  return h(
    'div',
    {},
    pageHead('Bens materiais', 'Objetos, casas e viagens que contam uma parte da tua história.'),
    bemForm(ctx, editing),
    choices('Mostrar', {
      name: 'filter',
      options: [
        ['todos', 'Todos'],
        ['firsts', 'Os primeiros'],
        ['peaks', 'Pontos altos'],
        ...Object.entries(BEM_CATEGORIES),
      ],
      selected: ['todos'],
      onchange: (e) => {
        filter = e.target.value;
        list.refresh();
      },
    }),
    list,
    honesty(
      'Os bens aparecem no capítulo V do Livro, sem o valor. As fotografias ficam só neste dispositivo.',
    ),
  );
}
