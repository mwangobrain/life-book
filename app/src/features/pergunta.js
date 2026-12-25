/** Perguntas-gatilho e formulário de memória (criar e editar). */
import { h } from '../ui/dom.js';
import { pageHead } from '../ui/components.js';
import { field, form, choices, button, readForm, checkbox } from '../ui/forms.js';
import { toast, confirmAction } from '../ui/feedback.js';
import { photoFrom, storedImage } from '../ui/images.js';
import { voiceInput } from '../ui/voz.js';
import { STAGES, EMOTIONS, QUESTIONS, stageById } from '../core/constants.js';
import { createMemory } from '../core/memories.js';
import { ageAt, stageForAge } from '../core/dates.js';
import { uid } from '../core/text.js';
import { navigate } from '../core/router.js';

export function render(ctx, params) {
  const editing = params.get('editar') && ctx.repo.get('memories', params.get('editar'));
  const draft = editing ? null : ctx.drafts.get('memory');
  const start = editing || draft || {};
  const suggested = stageForAge(ageAt(ctx.repo.profile().birthDate)).id;
  // Uma única fonte para a etapa: o seletor. A pergunta e a memória seguem-no sempre.
  let stage = editing ? editing.stage : params.get('etapa') || start.stage || suggested;
  if (!stageById(stage)) stage = suggested;
  let index = Math.max(0, QUESTIONS[stage].indexOf(start.question));

  const question = h('p.question', { 'aria-live': 'polite' });
  const usesQuestion = checkbox('Guardar esta pergunta com a memória', {
    name: 'withQuestion',
    checked: draft ? Boolean(draft.withQuestion) : true,
  });
  const showQuestion = () => {
    question.textContent = QUESTIONS[stage][index];
  };
  const step = (delta) => {
    const total = QUESTIONS[stage].length;
    index = (index + delta + total) % total;
    showQuestion();
    keepDraft();
  };

  const picker = choices('Etapa da vida', {
    name: 'stage',
    options: STAGES.map((s) => [s.id, s.name]),
    selected: [stage],
    onchange: (e) => {
      stage = e.target.value;
      index = 0;
      showQuestion();
    },
  });

  const read = () => readForm(memoryForm, ['emotions']);
  function keepDraft() {
    if (editing) return;
    const { photo, ...values } = read(); // eslint-disable-line no-unused-vars
    ctx.drafts.set('memory', { ...values, question: QUESTIONS[stage][index] });
  }

  // «O que aconteceu» aceita escrita, gravação no momento e ficheiro de áudio (§16):
  // o texto transcrito entra no campo e o autor revê-o antes de guardar.
  const narrativa = field('O que aconteceu', {
    name: 'narrative',
    as: 'textarea',
    rows: 10,
    required: true,
    maxlength: 200000,
    value: start.narrative,
    hint: 'Escreve como quem conta a alguém. O que se via, ouvia e cheirava ajuda a trazer o resto.',
  });
  const narrativaArea = narrativa.querySelector('textarea');
  const voz = voiceInput({
    api: () => (ctx.sync ? ctx.sync.api() : null),
    onText: (texto) => {
      const atual = narrativaArea.value.trimEnd();
      narrativaArea.value = atual ? `${atual}\n\n${texto}` : texto;
      narrativaArea.dispatchEvent(new Event('input', { bubbles: true }));
      narrativaArea.focus();
    },
  });
  if (typeof ctx.onLeave === 'function') ctx.onLeave(() => voz.destroy());

  const memoryForm = form(
    async (values) => {
      const photo = await photoFrom(values.photo);
      const oldImage = editing ? editing.imageId : '';
      const imageId = photo ? uid('img') : values.removePhoto ? '' : oldImage;
      const memory = createMemory({
        ...(editing || {}),
        ...values,
        question: editing ? editing.question : values.withQuestion && QUESTIONS[stage][index],
      });
      await ctx.repo.commit({
        put: [['memories', { ...memory, imageId }]],
        putBlobs: photo ? [{ id: imageId, blob: photo }] : [],
        removeBlobs: oldImage && oldImage !== imageId ? [oldImage] : [],
      });
      if (!editing) ctx.drafts.delete('memory');
      toast(editing ? 'Memória atualizada.' : 'Memória guardada no teu livro.');
      if (editing) navigate('busca', { memoria: memory.id });
      else navigate('linha-do-tempo');
    },
    {
      class: 'sheet',
      submit: editing ? 'Guardar alterações' : 'Guardar memória',
      multi: ['emotions'],
      oninput: keepDraft,
      secondary: [
        editing
          ? h('a.btn', { href: `#busca?memoria=${encodeURIComponent(editing.id)}` }, 'Cancelar')
          : button('Limpar', async () => {
              const { title, narrative } = read();
              if (
                (title || narrative) &&
                !(await confirmAction(
                  'Limpar o formulário?',
                  'O que escreveste aqui perde-se.',
                  'Limpar',
                ))
              ) {
                return;
              }
              ctx.drafts.delete('memory');
              navigate('pergunta', { etapa: stage });
            }),
      ],
    },
    picker,
    !editing &&
      h(
        'div.question-card',
        {},
        question,
        h(
          'div.actions',
          {},
          button('Pergunta anterior', () => step(-1), { kind: 'small' }),
          button('Outra pergunta', () => step(1), { kind: 'small' }),
        ),
        usesQuestion,
      ),
    editing && editing.question && h('p.question', {}, editing.question),
    field('Título', { name: 'title', required: true, maxlength: 160, value: start.title }),
    narrativa,
    voz.node,
    h(
      'div.columns',
      {},
      field('Pessoas', {
        name: 'people',
        maxlength: 500,
        value: start.people,
        hint: 'Separa por vírgulas: mãe, tio Paulo',
      }),
      field('Lugar', { name: 'place', maxlength: 200, value: start.place }),
      field('Bens', {
        name: 'bens',
        maxlength: 500,
        value: start.bens,
        hint: 'Objetos que fazem parte da história: primeira bicicleta',
      }),
      field('Fotografia', { name: 'photo', type: 'file', accept: 'image/*' }),
    ),
    editing &&
      editing.imageId &&
      h(
        'div',
        {},
        storedImage(ctx, editing.imageId, `Fotografia de “${editing.title}”`),
        checkbox('Remover a fotografia', { name: 'removePhoto' }),
      ),
    choices('O que sentiste', {
      name: 'emotions',
      type: 'checkbox',
      options: EMOTIONS.map((e) => [e.id, e.name]),
      selected: start.emotions || [],
    }),
  );
  showQuestion();
  return h(
    'div',
    {},
    pageHead(
      editing ? 'Editar memória' : 'Perguntas',
      editing ? null : 'Escolhe uma etapa, lê a pergunta e escreve o que vier.',
    ),
    memoryForm,
  );
}
