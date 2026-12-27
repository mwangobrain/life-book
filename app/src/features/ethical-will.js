/** Ethical Will e Cápsula do tempo: envelopes cifrados, fechados por omissão. */
import { h, live, paragraphs } from '../ui/dom.js';
import { pageHead, honesty, empty } from '../ui/components.js';
import { field, form, choices, checkbox, button } from '../ui/forms.js';
import { confirmAction, dialog, toast } from '../ui/feedback.js';
import { sealMessage, openSeal, isBeforeOpenDate, MIN_ENVELOPE_PASSWORD } from '../core/seals.js';
import { SEAL_KINDS } from '../core/constants.js';
import { formatDate, today } from '../core/dates.js';
import { forgetLegacyWill } from '../storage/import-v1.js';
import { ApiError, NetworkError } from '../services/api.js';

/** Mensagens do servidor em palavras simples — a entrega por email depende dele. */
const erroDaApi = (error) => {
  if (error instanceof ApiError) {
    if (error.status === 401)
      return 'a sessão no servidor terminou — entra outra vez em Os meus dados';
    if (error.status === 429) return 'foram muitos pedidos seguidos — espera uns minutos';
    if (error.status === 422 && error.details && error.details.fields)
      return Object.values(error.details.fields)[0];
    return error.message;
  }
  if (error instanceof NetworkError) return 'não consegui falar com o servidor';
  return (error && error.message) || 'não foi possível agora';
};

/**
 * Entrega a carta a quem não tem o sistema (§19): o envelope cifrado vai ao servidor,
 * que manda o primeiro email com a explicação, a palavra-passe e a data, e o segundo na data.
 */
async function entregarCarta(ctx, seal, password) {
  const api = ctx.sync.api();
  if (!api) throw new Error('Entra em Os meus dados para entregar cartas por email.');
  const antes = seal.entrega || {};
  let entrega;
  if (antes.id) {
    const r = await api.sealWelcome(antes.id, password);
    entrega = { ...antes, welcome: r.entrega, open: r.link };
  } else {
    const r = await api.sealCreate({
      kind: seal.kind,
      recipient: seal.recipient,
      recipientEmail: antes.email,
      openDate: seal.openDate,
      sealedAt: seal.sealedAt,
      sealedBy: seal.sealedBy,
      envelope: seal.envelope,
      password,
    });
    entrega = { id: r.seal.id, email: antes.email, welcome: r.entrega, open: r.seal.open };
  }
  await ctx.repo.commit({ put: [['seals', { ...seal, entrega }]] });
  return entrega;
}

/** Pede a palavra-passe (é ela que viaja no email) e entrega ou reenvia. */
async function dialogEntrega(ctx, seal) {
  const email = (seal.entrega && seal.entrega.email) || '';
  const reenvio = Boolean(seal.entrega && seal.entrega.id);
  await dialog(
    `${reenvio ? 'Reenviar o email para' : 'Entregar por email a'} ${seal.recipient}`,
    (close) => {
      const body = h('div');
      const fechar = h('button.btn', { type: 'button', onclick: () => close() }, 'Cancelar');
      body.append(
        form(
          async (values) => {
            try {
              const entrega = await entregarCarta(
                ctx,
                { ...seal, entrega: { email } },
                values.password,
              );
              toast(
                entrega.welcome === 'enviado'
                  ? `Email enviado para ${email}.`
                  : 'O servidor guardou a carta, mas o email ficou por enviar.',
              );
              close();
            } catch (error) {
              throw new Error(erroDaApi(error));
            }
          },
          { submit: reenvio ? 'Reenviar' : 'Entregar', secondary: [fechar], autocomplete: 'off' },
          h(
            'p.hint',
            {},
            `${email}: o servidor usa a palavra-passe só para provar que é a certa, e manda-a nesse email. Não fica guardada.`,
          ),
          field('Palavra-passe do envelope', {
            name: 'password',
            type: 'password',
            required: true,
            minlength: MIN_ENVELOPE_PASSWORD,
            autocomplete: 'off',
            autofocus: true,
          }),
        ),
      );
      ctx.onLeave(() => close());
      return [body];
    },
  );
}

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
    seal.entrega &&
      h(
        'p.hint',
        {},
        `Entrega por email a ${seal.entrega.email}: ${
          seal.entrega.welcome === 'enviado'
            ? 'primeiro email enviado'
            : 'primeiro email por enviar'
        }.`,
      ),
    h(
      'div.actions',
      {},
      seal.entrega &&
        button(
          seal.entrega.id ? 'Reenviar email' : 'Entregar agora',
          () => dialogEntrega(ctx, seal),
          { 'aria-label': `Entregar por email a carta para ${seal.recipient}` },
        ),
      seal.entrega &&
        seal.entrega.id &&
        button(
          'Retirar entrega',
          async () => {
            const ok = await confirmAction(
              `Retirar a entrega a ${seal.entrega.email}?`,
              'O link deixa de abrir a carta. A cópia selada neste dispositivo fica.',
              'Retirar',
            );
            if (!ok) return;
            const api = ctx.sync.api();
            if (api) await api.sealRevoke(seal.entrega.id).catch(() => {});
            const resto = { ...seal };
            delete resto.entrega;
            await ctx.repo.commit({ put: [['seals', resto]] });
          },
          { kind: 'danger' },
        ),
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
          if (!ok) return;
          if (seal.entrega && seal.entrega.id) {
            const api = ctx.sync.api();
            if (api) await api.sealRevoke(seal.entrega.id).catch(() => {});
          }
          await ctx.repo.commit({ remove: [['seals', seal.id]] });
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
      'Uma carta com o que queres deixar dito. Só abre com a palavra-passe do envelope — aqui ou no browser de quem a recebe.',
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
        const email = String(values.recipientEmail || '').trim();
        if (email && !values.openDate) {
          throw new Error('Escolhe a data em que a carta se abre: é nesse dia que o link segue.');
        }
        if (email && !ctx.sync.api()) {
          throw new Error('Entra em Os meus dados para entregar a carta por email a alguém.');
        }
        const seal = await sealMessage({ ...values, sealedBy: ctx.repo.profile().fullName });
        let aviso = 'Carta selada. O texto já não pode ser lido sem a palavra-passe.';
        let guardada = seal;
        if (email) {
          try {
            const entrega = await entregarCarta(
              ctx,
              { ...seal, entrega: { email } },
              values.password,
            );
            guardada = { ...seal, entrega };
            aviso =
              entrega.welcome === 'enviado'
                ? `Carta selada e enviada para ${email}. Abre a ${formatDate(seal.openDate)}.`
                : `Carta selada, mas o email ficou por enviar. Tenta «Entregar agora» no cartão.`;
          } catch (error) {
            guardada = { ...seal, entrega: { id: null, email, welcome: 'por_enviar' } };
            aviso = `Carta selada. O email não saiu: ${erroDaApi(error)}.`;
          }
        }
        await ctx.repo.commit({ put: [['seals', guardada]] });
        node.reset();
        if (legacy) await forgetLegacyWill(ctx.repo, ctx.profileId);
        if (legacyNote) legacyNote.remove();
        toast(aviso);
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
      field('Email de quem recebe (entrega por email)', {
        name: 'recipientEmail',
        type: 'email',
        maxlength: 200,
        hint: 'A pessoa recebe dois emails: agora, com a explicação e a palavra-passe; na data, com o link. Sem conta e sem instalar nada.',
      }),
      field('Abrir a partir de', {
        name: 'openDate',
        type: 'date',
        min: today(),
        value: start.openDate,
        hint: 'Com entrega por email, o link só mostra a carta a partir desta data. Sem email, é só um pedido no envelope.',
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
