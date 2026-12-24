/** Vida Digital: plano de pesquisa em 7 blocos, validado à mão. */
import { h, live } from '../ui/dom.js';
import { pageHead, honesty } from '../ui/components.js';
import { field, form, choices } from '../ui/forms.js';
import { confirmAction, toast } from '../ui/feedback.js';
import { MARITAL, VIDA_BLOCOS, VIDA_STATUS } from '../core/constants.js';
import { createVidaPlan, setBlockStatus, setBlockNotes, compareWithProfile } from '../core/vida.js';
import { today } from '../core/dates.js';

export function render(ctx) {
  const profile = ctx.repo.profile();
  const plan = () => ctx.repo.get('vida', 'vida');
  const start = plan() || {
    name: profile.fullName,
    birth: profile.birthDate,
    marital: profile.maritalStatus,
  };
  const save = (next) => ctx.repo.commit({ put: [['vida', { ...next, id: 'vida' }]] });

  const block = (state) => {
    const info = VIDA_BLOCOS.find((b) => b.id === state.id);
    const notes = field('O que encontraste', {
      as: 'textarea',
      rows: 2,
      maxlength: 5000,
      value: state.notes,
      onchange: async (e) => {
        const { value } = e.target;
        await save(setBlockNotes(plan(), state.id, value));
      },
    });
    return h(
      'li',
      {},
      h('h3', {}, info.name),
      h('p', {}, info.what),
      choices('O que se diz aqui é', {
        name: `vida-${state.id}`,
        options: Object.entries(VIDA_STATUS),
        selected: [state.status],
        onchange: (e) => save(setBlockStatus(plan(), state.id, e.target.value)),
      }),
      notes,
    );
  };

  // As caixas de texto não podem ser redesenhadas a meio da escrita: só quando o plano é novo.
  const area = h('div');
  const summary = live(ctx, () => {
    const current = plan();
    if (!current) return null;
    const checked = current.blocks.filter((b) => b.status !== 'pending').length;
    const diffs = compareWithProfile(current, ctx.repo.profile());
    return [
      h('p.meta', { role: 'status' }, `${checked} de ${current.blocks.length} blocos validados`),
      diffs.length > 0 &&
        h(
          'div.warning',
          {},
          h('p', {}, 'Não bate certo com o teu perfil:'),
          h(
            'ul',
            {},
            diffs.map((d) => h('li', {}, d)),
          ),
        ),
    ];
  });
  const drawPlan = () => {
    const current = plan();
    area.replaceChildren(
      ...(current
        ? [h('h2', {}, 'O teu plano'), summary, h('ol.records', {}, current.blocks.map(block))]
        : []),
    );
  };
  drawPlan();

  return h(
    'div',
    {},
    pageHead(
      'Vida digital',
      'O que existe sobre ti na internet, em sete blocos, para confirmares um a um.',
    ),
    form(
      async (values) => {
        const current = plan();
        if (current && current.blocks.some((b) => b.status !== 'pending' || b.notes)) {
          const text = 'As validações e notas do plano atual são substituídas.';
          if (!(await confirmAction('Criar um plano novo?', text, 'Criar de novo'))) return;
        }
        await save(
          createVidaPlan({
            name: values.name.trim(),
            birth: values.birth,
            marital: values.marital,
          }),
        );
        drawPlan();
        toast('Plano criado.');
      },
      { class: 'sheet', submit: plan() ? 'Criar plano de novo' : 'Criar plano' },
      h(
        'div.columns',
        {},
        field('Nome a pesquisar', {
          name: 'name',
          required: true,
          maxlength: 120,
          value: start.name,
        }),
        field('Data de nascimento', {
          name: 'birth',
          type: 'date',
          max: today(),
          value: start.birth,
        }),
        field('Estado civil', {
          name: 'marital',
          as: 'select',
          required: true,
          options: MARITAL.map((m) => [m, m]),
          value: start.marital,
        }),
      ),
    ),
    area,
    honesty(
      'A aplicação não pesquisa por ti: a pesquisa automática precisa de um serviço pago. ' +
        'Procura só informação pública e regista aqui o que encontrares. Nada disto sai do teu livro.',
    ),
  );
}
