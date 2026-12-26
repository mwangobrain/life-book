/**
 * Colaboração à distância (§18): links públicos para quem não tem a aplicação.
 *
 * O autor cria um link, a pessoa escreve ou grava e envia, e a memória só entra no
 * livro quando ele aprova. A aprovação manda um email de agradecimento a quem enviou.
 */
import { h } from '../ui/dom.js';
import { empty, honesty } from '../ui/components.js';
import { field, form, button } from '../ui/forms.js';
import { confirmAction, toast } from '../ui/feedback.js';
import { createMemory } from '../core/memories.js';
import { STAGES } from '../core/constants.js';
import { formatDate } from '../core/dates.js';
import { uid } from '../core/text.js';
import { ApiError, NetworkError } from '../services/api.js';
import { hashFor } from '../core/router.js';

const erroDaApi = (error) => {
  if (error instanceof ApiError) {
    if (error.status === 401)
      return 'A sessão no servidor terminou. Entra outra vez em Os meus dados.';
    if (error.status === 429) return 'Foram muitos pedidos seguidos. Espera uns minutos.';
    return error.message;
  }
  if (error instanceof NetworkError) return 'Não consegui falar com o servidor.';
  return (error && error.message) || 'Não foi possível fazer isto agora.';
};

const dataCurta = (iso) => (iso ? formatDate(iso) : '');

/** Link público criado, com o botão de copiar. */
function caixaDoLink(link) {
  const campo = h('input', { readonly: true, value: link.url, 'aria-label': 'Endereço do link' });
  return h(
    'div.link-caixa',
    {},
    h('p.kicker', {}, `Válido até ${dataCurta(link.expiresAt)}`),
    h(
      'div.linha-copiar',
      {},
      campo,
      h(
        'button.btn.small',
        {
          type: 'button',
          onclick: async () => {
            try {
              await navigator.clipboard.writeText(link.url);
              toast('Link copiado.');
            } catch {
              campo.select();
              toast('Selecciona e copia o endereço.', 'info');
            }
          },
        },
        'Copiar',
      ),
    ),
  );
}

/** O cartão de uma memória que chegou por link. */
function cartaoDaSubmissao(ctx, submissao, aoMudar) {
  const aprovar = async () => {
    const cliente = ctx.sync.api();
    try {
      let imageId;
      if (submissao.hasImage) {
        const media = await cliente.collabSubmissionMedia(submissao.id);
        const bytes = Uint8Array.from(atob(media.base64), (c) => c.charCodeAt(0));
        const id = uid('img');
        await ctx.repo.commit({
          putBlobs: [{ id, blob: new Blob([bytes], { type: media.mimeType }) }],
        });
        imageId = id;
      }
      const memoria = createMemory({
        stage: submissao.stage || 'adulto',
        title: submissao.title,
        narrative: submissao.narrative,
        source: `partilhada por ${submissao.authorName}`,
        imageId,
      });
      await ctx.repo.commit({ put: [['memories', memoria]] });
      const decisao = await cliente.collabReview(submissao.id, 'approve');
      toast(
        decisao.thanked
          ? `Aprovada. Já está no livro e ${submissao.authorName} recebeu o agradecimento.`
          : `Aprovada. O email de agradecimento ficou por enviar (falta configurar o envio).`,
        decisao.thanked ? 'ok' : 'info',
      );
      aoMudar();
    } catch (error) {
      toast(erroDaApi(error), 'error');
    }
  };

  const recusar = async () => {
    const confirmado = await confirmAction(
      'Recusar esta memória?',
      `O texto de ${submissao.authorName} fica apagado do servidor e não entra no livro.`,
      'Recusar',
    );
    if (!confirmado) return;
    try {
      await ctx.sync.api().collabReview(submissao.id, 'reject');
      toast('Memória recusada.');
      aoMudar();
    } catch (error) {
      toast(erroDaApi(error), 'error');
    }
  };

  return h(
    'li',
    {},
    h('h3', {}, submissao.title),
    h(
      'p.meta',
      {},
      h('span', {}, `de ${submissao.authorName}`),
      submissao.transcribed && h('span', {}, 'escrita por voz'),
      h('span', {}, dataCurta(submissao.createdAt)),
    ),
    h('p.prewrap', {}, submissao.narrative),
    submissao.hasImage && h('p.hint', {}, 'Traz uma fotografia: entra no livro quando aprovares.'),
    h(
      'div.actions',
      {},
      button('Aprovar', aprovar, { kind: 'primary' }),
      button('Recusar', recusar),
    ),
  );
}

export function colaboracaoDistante(ctx) {
  const api = () => (ctx.sync ? ctx.sync.api() : null);
  const painel = h('div');
  let links = [];
  let submissoes = [];
  let novoLink = null;
  let aCarregar = false;
  let erro = '';

  const paint = () => {
    if (!api()) {
      painel.replaceChildren(
        h(
          'p.warning',
          {},
          'Para convidar alguém de fora, liga a tua conta ao servidor em Os meus dados → Sincronização. ',
          h('a', { href: hashFor('dados') }, 'Ligar a conta'),
        ),
      );
      return;
    }
    const nos = [
      h('h2', {}, 'Quem está longe também pode contar'),
      honesty(
        'Crias um link, a pessoa abre no browser dela sem instalar nada, escreve ou grava e envia. A memória só entra no livro quando aprovares; até lá fica no servidor, que a pode ler.',
      ),
      erro && h('p.form-error', { role: 'alert' }, erro),
      formularioDeLink(),
      novoLink && caixaDoLink(novoLink),
      links.length
        ? h(
            'ul.links',
            {},
            links.map((link) =>
              h(
                'li',
                {},
                h(
                  'span',
                  {},
                  `Criado a ${dataCurta(link.createdAt)} · válido até ${dataCurta(link.expiresAt)}`,
                ),
                link.pending ? h('b', {}, ` · ${link.pending} à espera`) : null,
                h(
                  'button.link',
                  {
                    type: 'button',
                    onclick: async () => {
                      const confirmado = await confirmAction(
                        'Fechar este link?',
                        'Quem o tiver deixa de conseguir enviar memórias por ele.',
                        'Fechar link',
                      );
                      if (!confirmado) return;
                      try {
                        await api().collabRevokeLink(link.id);
                        toast('Link fechado.');
                        carregar();
                      } catch (e) {
                        toast(erroDaApi(e), 'error');
                      }
                    },
                  },
                  'Fechar',
                ),
              ),
            ),
          )
        : null,
      h('h2', {}, `Chegaram por link (${submissoes.length})`),
      aCarregar
        ? h('p.hint', {}, 'A procurar memórias…')
        : submissoes.length
          ? h(
              'ul.records',
              {},
              submissoes.map((s) => cartaoDaSubmissao(ctx, s, carregar)),
            )
          : empty('Ainda não chegou nada por link.'),
    ];
    // replaceChildren trata null e false como texto: só entram nós de verdade.
    painel.replaceChildren(...nos.filter(Boolean));
  };

  function formularioDeLink() {
    return form(
      async (values) => {
        const cliente = api();
        const { link } = await cliente.collabCreateLink({
          ownerName: ctx.repo.profile().fullName,
          stage: String(values.stage || ''),
          question: String(values.question || ''),
        });
        novoLink = link;
        erro = '';
        await carregar();
      },
      { submit: 'Criar link' },
      h(
        'div.columns',
        {},
        field('Etapa', {
          name: 'stage',
          as: 'select',
          options: [['', 'Sem etapa fixa'], ...STAGES.map((s) => [s.id, s.name])],
        }),
        field('Pergunta do convite', {
          name: 'question',
          maxlength: 300,
          hint: 'Aparece no topo da página, como um convite a lembrar-se.',
        }),
      ),
    );
  }

  async function carregar() {
    const cliente = api();
    if (!cliente) {
      paint();
      return;
    }
    aCarregar = true;
    erro = '';
    paint();
    try {
      const [lista, chegadas] = await Promise.all([
        cliente.collabLinks(),
        cliente.collabSubmissions('pending'),
      ]);
      links = lista.links || [];
      submissoes = chegadas.submissions || [];
    } catch (error) {
      erro = erroDaApi(error);
    } finally {
      aCarregar = false;
      paint();
    }
  }

  paint();
  if (api()) carregar();
  return painel;
}
