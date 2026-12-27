/** Pessoas que marcaram a vida do autor. */
import { h, live } from '../ui/dom.js';
import { pageHead, honesty, empty } from '../ui/components.js';
import { field, form, choices, checkbox, button } from '../ui/forms.js';
import { confirmAction, toast } from '../ui/feedback.js';
import { PERSON_STATUS } from '../core/constants.js';
import { GRUPOS, grupoDe, geracoes, nomesDosPais, porGrupo } from '../core/family.js';
import { photoFrom, storedImage } from '../ui/images.js';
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
      const foto = values.photo && values.photo.size ? await photoFrom(values.photo) : null;
      const id = editing ? editing.id : uid('p');
      const imageId = foto ? `${id}-foto` : editing && editing.imageId ? editing.imageId : '';
      const pais = (Array.isArray(values.parents) ? values.parents : [])
        .filter((p) => p && p !== id)
        .slice(0, 2);
      await ctx.repo.commit({
        put: [
          [
            'people',
            {
              id,
              createdAt: editing ? editing.createdAt : new Date().toISOString(),
              ...editing,
              ...values,
              name: values.name.trim(),
              death_date,
              inBook: Boolean(values.inBook),
              grupo: grupoDe(values),
              parents: pais,
              imageId,
            },
          ],
        ],
        putBlobs: foto ? [{ id: imageId, blob: foto }] : [],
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
    choices('Onde fica na árvore', {
      name: 'grupo',
      options: GRUPOS.map((g) => [g.id, g.nome]),
      selected: [grupoDe(start)],
    }),
    h(
      'fieldset.choices',
      {},
      h('legend', {}, 'Filho(a) de'),
      h(
        'p.hint',
        {},
        'Até duas pessoas da lista. É isto que desenha as gerações da família; sem pais, fica no alto da árvore.',
      ),
      ...(ctx.repo.all('people').filter((p) => !editing || p.id !== editing.id).length
        ? ctx.repo
            .all('people')
            .filter((p) => !editing || p.id !== editing.id)
            .sort((a, b) => a.name.localeCompare(b.name, 'pt'))
            .map((p) =>
              checkbox(p.name, {
                name: 'parents',
                value: p.id,
                checked: Array.isArray(start.parents) && start.parents.includes(p.id),
              }),
            )
        : [h('p.hint', {}, 'Ainda não há mais ninguém para escolher.')]),
    ),
    field('Fotografia', {
      name: 'photo',
      type: 'file',
      accept: 'image/*',
      hint: 'Opcional. Aparece no cartão da árvore.',
    }),
    editing &&
      editing.imageId &&
      h('div', {}, storedImage(ctx, editing.imageId, `Fotografia de ${editing.name}`)),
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

  /** O cartão de uma pessoa: fotografia, nome, relação e o que dela se sabe. */
  function cartao(p, porId) {
    const filhoDe = nomesDosPais(p, porId);
    const ligadas = linkedMemoriesForPerson(ctx.repo.all('memories'), p).length;
    const foto = p.imageId ? h('span.pessoa-foto', { 'data-foto': p.imageId }) : null;
    return h(
      'details.pessoa-no',
      { 'data-key': p.id },
      h(
        'summary',
        {},
        foto,
        h(
          'span.pessoa-quem',
          {},
          h('strong', {}, p.name),
          h(
            'span.meta',
            {},
            p.relation ? `${p.relation} · ` : '',
            p.inBook ? 'aparece no Livro' : 'fora do Livro',
          ),
        ),
      ),
      h(
        'div.pessoa-ficha',
        {},
        h(
          'p.meta',
          {},
          h('span', {}, PERSON_STATUS[p.status]),
          p.birth_date && h('span', {}, `nasceu a ${formatDate(p.birth_date)}`),
          p.death_date && h('span', {}, `partiu a ${formatDate(p.death_date)}`),
        ),
        filhoDe.length ? h('p.meta', {}, `filho(a) de ${filhoDe.join(' e ')}`) : null,
        p.notes && h('p.prewrap', {}, p.notes),
        h(
          'div.actions',
          {},
          ligadas > 0 &&
            h(
              'a',
              { href: hashFor('busca', { q: p.name }) },
              plural(ligadas, 'memória ligada', 'memórias ligadas'),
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
      ),
    );
  }

  /** A família em gerações: uma fila por nível, da raiz para os netos. */
  function arvoreDaFamilia(pessoas) {
    const { niveis, porId } = geracoes(pessoas);
    const vazio = niveis.every((n) => !n.length);
    if (vazio) return h('p', {}, 'Sem ninguém nesta parte da árvore.');
    return h(
      'div.arvore',
      {},
      niveis.map((ids, nivel) =>
        ids.length
          ? h(
              'div.geracao',
              { 'data-nivel': String(nivel) },
              h(
                'p.geracao__rotulo',
                {},
                nivel === 0 ? 'Primeira geração' : `${nivel + 1}.ª geração`,
              ),
              h(
                'ul.geracao__fila',
                {},
                ids
                  .map((id) => porId.get(id))
                  .filter(Boolean)
                  .map((p) => h('li', {}, cartao(p, porId))),
              ),
            )
          : null,
      ),
    );
  }

  /** Amigos, colegas e outros: um círculo de cartões, sem gerações. */
  function circulo(pessoas) {
    return h(
      'ul.circulo',
      {},
      pessoas.map((p) => h('li', {}, cartao(p, new Map(pessoas.map((x) => [x.id, x]))))),
    );
  }

  const list = live(ctx, () => {
    const all = ctx.repo.all('people');
    if (!all.length) return empty('Ainda não adicionaste ninguém. Quem te vem primeiro à cabeça?');
    const mostradas = all.filter((p) => filter === 'todos' || p.status === filter);
    if (!mostradas.length) return h('p', {}, 'Ninguém nesta lista.');
    const grupos = porGrupo(mostradas);
    return h(
      'div',
      {},
      grupos.map((grupo) =>
        grupo.pessoas.length
          ? h(
              'section.grupo-pessoas',
              { 'data-grupo': grupo.id },
              h('h2', {}, grupo.nome),
              h('p.hint', {}, grupo.descricao),
              grupo.id === 'familia' ? arvoreDaFamilia(grupo.pessoas) : circulo(grupo.pessoas),
            )
          : null,
      ),
    );
  });

  // As fotografias dos cartões vêm de blobs: preenche-se o fundo depois de pintar.
  const pintarFotos = () => {
    [...document.querySelectorAll('[data-foto]')].forEach(async (no) => {
      if (no.dataset.pronto) return;
      no.dataset.pronto = '1';
      const blob = await ctx.repo.blob(no.dataset.foto);
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      no.style.backgroundImage = `url(${url})`;
      no.dataset.url = url;
    });
  };
  list.repaint = () => {
    pintarFotos();
    list.refresh();
    pintarFotos();
  };
  pintarFotos();
  ctx.onLeave(() => {
    [...document.querySelectorAll('[data-url]')].forEach((no) =>
      URL.revokeObjectURL(no.dataset.url),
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
