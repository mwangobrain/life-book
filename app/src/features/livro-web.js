/** Livro Web: publicação opcional de capítulos no servidor, com credenciais que expiram. */
import { h } from '../ui/dom.js';
import { linkButton, honesty } from '../ui/components.js';
import { field, form, choices, button } from '../ui/forms.js';
import { confirmAction, dialog, toast } from '../ui/feedback.js';
import { buildWebSections } from '../core/book.js';
import { formatDate, today } from '../core/dates.js';
import { chaptersOf } from './livro.js';

/** Só deixa passar endereços web: o valor vem do servidor. */
const safeUrl = (value) => (/^https?:\/\//.test(value) ? value : '');

const showCredentials = (share) =>
  dialog('Livro publicado', (close) => [
    h('p', {}, 'Envia estes dados à pessoa. A palavra-passe só aparece agora.'),
    h(
      'dl.credentials',
      {},
      [
        ['Endereço', safeUrl(share.url)],
        ['Utilizador', share.username],
        ['Palavra-passe', share.password],
        ['Válido até', formatDate(share.expiresAt)],
      ].map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v))),
    ),
    h(
      'div.actions',
      {},
      h('button.btn.primary', { type: 'button', onclick: () => close() }, 'Já guardei'),
    ),
  ]);

export function webBook(ctx) {
  const api = ctx.sync.api();
  if (!api) {
    return h(
      'section.no-print',
      {},
      h('h2', {}, 'Livro Web'),
      h('p', {}, 'Para mostrares capítulos na web a quem escolheres, liga primeiro uma conta.'),
      linkButton('Ligar uma conta', 'dados', {}, 'quiet'),
    );
  }

  const list = h('div', { 'aria-live': 'polite' }, h('p', {}, 'A carregar as partilhas…'));
  const load = async () => {
    try {
      const shares = await api.listShares();
      list.replaceChildren(
        shares.length
          ? h(
              'ul.records',
              {},
              shares.map((s) => {
                const ended = s.revokedAt || s.expiresAt < new Date().toISOString();
                return h(
                  'li',
                  {},
                  h('h3', {}, s.label),
                  h(
                    'p.meta',
                    {},
                    h('span', {}, s.username),
                    h('span', {}, ended ? 'terminada' : `até ${formatDate(s.expiresAt)}`),
                    h('span', {}, `aberta ${s.unlockCount} vezes`),
                  ),
                  !ended &&
                    button(
                      'Terminar partilha',
                      async () => {
                        const ok = await confirmAction(
                          `Terminar a partilha com ${s.label}?`,
                          'A pessoa deixa de conseguir abrir o livro.',
                          'Terminar',
                        );
                        if (!ok) return;
                        await api.revokeShare(s.id);
                        await load();
                      },
                      { kind: 'small' },
                    ),
                );
              }),
            )
          : h('p', {}, 'Ainda não partilhaste o livro com ninguém.'),
      );
    } catch {
      list.replaceChildren(
        h('p', {}, 'Sem ligação ao servidor. As partilhas aparecem quando voltar.'),
      );
    }
  };
  load();

  const inAMonth = today(new Date(Date.now() + 30 * 86400000));
  const inAYear = today(new Date(Date.now() + 364 * 86400000));
  return h(
    'section.no-print',
    {},
    h('h2', {}, 'Livro Web'),
    honesty(
      'Ao publicares, os capítulos escolhidos ficam legíveis no servidor, ao contrário da sincronização, que vai cifrada. ' +
        'Só segue texto. Nenhuma página consegue impedir uma fotografia ao ecrã.',
    ),
    form(
      async (values) => {
        const sections = buildWebSections(chaptersOf(ctx.repo), values.chapters);
        if (!sections.length) throw new Error('Escolhe pelo menos um capítulo com texto.');
        const share = await api.createShare({
          label: values.label.trim(),
          title: `O Livro Vivo de ${ctx.repo.profile().fullName}`,
          expiresAt: new Date(`${values.expires}T23:59:59`).toISOString(),
          sections,
        });
        await showCredentials(share);
        toast('Partilha criada.');
        await load();
      },
      { class: 'sheet', submit: 'Publicar para esta pessoa', multi: ['chapters'] },
      field('Para quem', { name: 'label', required: true, maxlength: 80 }),
      field('Pode ler até', {
        name: 'expires',
        type: 'date',
        required: true,
        min: today(),
        max: inAYear,
        value: inAMonth,
      }),
      choices('Capítulos públicos', {
        name: 'chapters',
        type: 'checkbox',
        options: chaptersOf(ctx.repo).map((c) => [c.id, `${c.numeral}. ${c.title}`]),
      }),
    ),
    list,
  );
}
