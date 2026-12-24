/** Ethical Will e Cápsula do tempo: envelopes cifrados, fechados por omissão. */
import { h, live, paragraphs } from '../ui/dom.js';
import { pageHead, honesty, empty } from '../ui/components.js';
import { field, form, choices, checkbox, button } from '../ui/forms.js';
import { confirmAction, dialog, toast } from '../ui/feedback.js';
import { sealMessage, openSeal, isBeforeOpenDate, MIN_ENVELOPE_PASSWORD } from '../core/seals.js';
import { SEAL_KINDS } from '../core/constants.js';
import { formatDate, today } from '../core/dates.js';
import { forgetLegacyWill } from '../storage/import-v1.js';

/** Pede a palavra-passe e mostra a carta. O texto vive só dentro do diálogo aberto. */
async function openEnvelope(ctx, seal) {
  await dialog(`Abrir o envelope para ${seal.recipient}`, (close) => {
    const body = h('div');
    const closeButton = (label) =>
      h('button.btn', { type: 'button', onclick: () => close() }, label);
    body.append(
      form(
        async (values) => {
          let text;
          try {
            text = await openSeal(seal, values.password);
          } catch (e) {
            if (e.name !== 'WrongPasswordError') throw e;
            throw new Error('A palavra-passe não abre este envelope, ou o envelope foi alterado.');
          }
          const letter = h('div.letter', { tabindex: '0' }, paragraphs(text));
          body.replaceChildren(
            letter,
            h('p.hint', {}, `De ${seal.sealedBy}, selado a ${formatDate(seal.sealedAt)}.`),
            h('div.actions', {}, closeButton('Fechar o envelope')),
          );
          letter.focus();
        },
        { submit: 'Abrir', secondary: [closeButton('Cancelar')], autocomplete: 'off' },
        isBeforeOpenDate(seal) &&
          h(
            'p.warning',
            {},
            `${seal.sealedBy} pediu que só fosse aberto a partir de ${formatDate(seal.openDate)}.`,
          ),
        field('Palavra-passe do envelope', {
          name: 'password',
          type: 'password',
          required: true,
          autocomplete: 'off',
          autofocus: true,
        }),
        checkbox(`Sou ${seal.recipient}, ou tenho autorização para abrir`, { required: true }),
      ),
    );
    ctx.onLeave(() => close());
    return [body];
  });
}

function envelope(ctx, seal) {
  return h(
    'li.envelope',
    {},
    h('span.wax', { 'aria-hidden': 'true' }),
    h('h2', {}, `Para ${seal.recipient}`),
    h(
      'p.meta',
      {},
      h('span', {}, SEAL_KINDS[seal.kind]),
      h('span', {}, `selado a ${formatDate(seal.sealedAt)}`),
      seal.openDate && h('span', {}, `abrir a partir de ${formatDate(seal.openDate)}`),
    ),
    h(
      'div.actions',
      {},
      button('Abrir envelope', () => openEnvelope(ctx, seal), {
        'data-key': seal.id,
        'aria-label': `Abrir envelope para ${seal.recipient}`,
      }),
      button(
        'Destruir',
        async () => {
          const text = 'A mensagem desaparece para sempre, mesmo para quem tem a palavra-passe.';
          const ok = await confirmAction(
            `Destruir o envelope para ${seal.recipient}?`,
            text,
            'Destruir',
          );
          if (ok) await ctx.repo.commit({ remove: [['seals', seal.id]] });
        },
        { kind: 'danger', 'aria-label': `Destruir envelope para ${seal.recipient}` },
      ),
    ),
  );
}

export async function render(ctx) {
  const legacy = await ctx.repo.device(`legacyWill:${ctx.profileId}`);
  const start = legacy || {};
  const legacyNote =
    legacy &&
    h(
      'p.warning',
      {},
      'A versão anterior guardava a tua mensagem sem proteção. Está aqui em baixo: escolhe uma palavra-passe e sela-a.',
    );
  return h(
    'div',
    {},
    pageHead(
      'Ethical Will',
      'Uma carta com o que queres deixar dito. Só abre com a palavra-passe do envelope.',
    ),
    live(ctx, () => {
      const seals = ctx.repo.all('seals').sort((a, b) => b.sealedAt.localeCompare(a.sealedAt));
      return seals.length
        ? h(
            'ul.envelopes',
            {},
            seals.map((s) => envelope(ctx, s)),
          )
        : empty('Ainda não selaste nenhuma carta.');
    }),
    h('h2', {}, 'Selar uma carta'),
    legacyNote,
    form(
      async (values, node) => {
        if (values.password !== values.password2) {
          throw new Error('As duas palavras-passe não são iguais.');
        }
        const seal = await sealMessage({ ...values, sealedBy: ctx.repo.profile().fullName });
        await ctx.repo.commit({ put: [['seals', seal]] });
        node.reset();
        node.elements.content.value = '';
        node.elements.recipient.value = '';
        if (legacy) await forgetLegacyWill(ctx.repo, ctx.profileId);
        if (legacyNote) legacyNote.remove();
        toast('Carta selada. O texto já não pode ser lido sem a palavra-passe.');
      },
      { class: 'sheet', submit: 'Selar envelope', autocomplete: 'off' },
      choices('Tipo', {
        name: 'kind',
        options: Object.entries(SEAL_KINDS),
        selected: ['ethical-will'],
      }),
      field('Para quem', {
        name: 'recipient',
        required: true,
        maxlength: 120,
        value: start.recipient,
      }),
      field('Mensagem', {
        name: 'content',
        as: 'textarea',
        rows: 10,
        required: true,
        maxlength: 200000,
        value: start.content,
        hint: 'Valores, agradecimentos, pedidos de perdão, desejos. Não substitui um testamento legal.',
      }),
      field('Abrir a partir de', {
        name: 'openDate',
        type: 'date',
        min: today(),
        value: start.openDate,
        hint: 'Aparece como pedido no envelope. Quem tiver a palavra-passe consegue abrir antes.',
      }),
      h(
        'div.columns',
        {},
        field('Palavra-passe do envelope', {
          name: 'password',
          type: 'password',
          required: true,
          minlength: MIN_ENVELOPE_PASSWORD,
          autocomplete: 'new-password',
          hint: `Pelo menos ${MIN_ENVELOPE_PASSWORD} caracteres. Uma frase de quatro palavras é mais segura.`,
        }),
        field('Repete a palavra-passe', {
          name: 'password2',
          type: 'password',
          required: true,
          autocomplete: 'new-password',
        }),
      ),
      h(
        'p.warning',
        {},
        'Se esta palavra-passe se perder, ninguém consegue recuperar a carta. Entrega-a ao destinatário por outro meio.',
      ),
    ),
    honesty(
      'A aplicação não confirma a identidade de quem abre: a palavra-passe é a única chave. ' +
        'Nem a palavra-passe nem o texto ficam guardados.',
    ),
  );
}
