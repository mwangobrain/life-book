/**
 * Conversa segura (§17): um espaço para falar do que custa, guardado num envelope
 * que só abre com a palavra-passe.
 *
 * O que fica no dispositivo é só o envelope; as mensagens em claro vivem na memória
 * desta página. A palavra-passe vive na memória da aplicação — nunca é gravada.
 */
import { h } from '../ui/dom.js';
import { pageHead, honesty, empty } from '../ui/components.js';
import { button, form } from '../ui/forms.js';
import { confirmAction, toast } from '../ui/feedback.js';
import { ApiError, NetworkError } from '../services/api.js';
import { WrongPasswordError } from '../core/crypto.js';
import { formatDateTime } from '../core/dates.js';
import { hashFor } from '../core/router.js';
import {
  APOIO,
  AVISO,
  MAX_MENSAGENS,
  MAX_TEXTO,
  MIN_PASSWORD,
  abrirConversa,
  acrescentar,
  conversaEmRisco,
  novaConversa,
  paraEnviar,
  selarConversa,
} from '../core/conversa.js';

/** A palavra-passe fica só em memória, enquanto a aplicação estiver aberta. */
const sessao = { profileId: '', password: '' };

/** O que dizer ao autor conforme o que aconteceu. */
export function explicarErroDeConversa(error) {
  if (error instanceof ApiError) {
    if (error.code === 'conversa_unavailable') {
      return 'O servidor ainda não tem o acompanhante configurado. Podes escrever no livro enquanto isso.';
    }
    if (error.code === 'provider_timeout') {
      return 'O acompanhante demorou demasiado a responder.';
    }
    if (error.code === 'provider_error') {
      return 'O acompanhante não conseguiu responder agora.';
    }
    if (error.status === 429) {
      return 'Foram muitas mensagens seguidas. Espera uns minutos e continua.';
    }
    if (error.status === 401) {
      return 'A sessão no servidor terminou. Entra outra vez em Os meus dados → Sincronização.';
    }
    return error.message || 'Não foi possível falar com o acompanhante.';
  }
  if (error instanceof NetworkError) return 'Não consegui falar com o servidor.';
  return (error && error.message) || 'Não foi possível falar com o acompanhante.';
}

const dataCurta = (iso) => formatDateTime(iso) || 'sem data';

const porMaisRecente = (a, b) => String(b.lastAt || '').localeCompare(String(a.lastAt || ''));

export function render(ctx) {
  if (sessao.profileId !== ctx.profileId) {
    sessao.profileId = ctx.profileId;
    sessao.password = '';
  }

  const api = () => (ctx.sync ? ctx.sync.api() : null);
  const drafts = ctx.drafts || new Map();
  let aberta = null;
  let vista = 'chat';
  // O que está escrito sobrevive a sair da página (por exemplo para ligar a conta).
  let rascunho = String(drafts.get('conversa') || '');
  let erro = '';
  let aEnviar = false;

  if (ctx.sync && typeof ctx.sync.subscribe === 'function' && typeof ctx.onLeave === 'function') {
    ctx.onLeave(ctx.sync.subscribe(() => paint()));
  }

  const corpo = h('div');
  const raiz = h(
    'div',
    {},
    pageHead(
      'Conversa',
      'Um espaço para falar do que custa — guardado num envelope que só abre com a tua palavra-passe.',
    ),
    honesty(
      AVISO,
      ' Se estiveres em perigo, liga o 111 (emergência em Angola) ou o número de emergência do país onde estás.',
    ),
    corpo,
  );
  paint();

  function paint() {
    corpo.replaceChildren(...conteudo());
  }

  function conteudo() {
    if (!sessao.password) return [trancada()];
    if (vista === 'lista') return [lista()];
    if (!aberta) aberta = novaConversa();
    return [chat()];
  }

  /** Password escolhida na primeira vez: dois campos iguais, mínimo 8. */
  function formularioNova() {
    return form(
      async (values) => {
        const senha = String(values.senha || '');
        if (senha.length < MIN_PASSWORD) {
          throw new Error(`A palavra-passe precisa de pelo menos ${MIN_PASSWORD} caracteres.`);
        }
        if (senha !== String(values.senha2 || ''))
          throw new Error('As palavras-passe não são iguais.');
        sessao.password = senha;
        aberta = novaConversa();
        vista = 'chat';
        erro = '';
        paint();
      },
      { submit: 'Começar a conversa' },
      h(
        'p',
        {},
        'Escolhe uma palavra-passe só para esta conversa. Sem ela, ninguém — nem tu — abre o que está guardado.',
      ),
      passwordField('Palavra-passe da conversa', 'senha', 'new-password'),
      passwordField('Repete a palavra-passe', 'senha2', 'new-password'),
      h('p.hint', {}, 'Guarda-a num sítio seguro: não há forma de a recuperar.'),
    );
  }

  /** Já há conversas guardadas: abrir com a palavra-passe. */
  function formularioAbrir(rows) {
    return form(
      async (values) => {
        try {
          const conversa = await abrirConversa(rows[0], String(values.senha || ''));
          sessao.password = String(values.senha || '');
          aberta = conversa;
          vista = 'chat';
          erro = '';
          paint();
        } catch (error) {
          if (error instanceof WrongPasswordError) {
            throw new Error('Palavra-passe errada. Tenta outra vez.');
          }
          throw error;
        }
      },
      { submit: 'Abrir' },
      h(
        'p',
        {},
        rows.length === 1
          ? 'A tua conversa está fechada. Abre-a com a palavra-passe que escolheste.'
          : `Tens ${rows.length} conversas guardadas. A mais recente abre-se com a palavra-passe que escolheste.`,
      ),
      passwordField('Palavra-passe da conversa', 'senha', 'current-password'),
      h(
        'p.hint',
        {},
        'O que fica neste dispositivo é o envelope cifrado: sem a palavra-passe não se lê nada.',
      ),
    );
  }

  function passwordField(label, name, autocomplete) {
    return h(
      'div.field',
      {},
      h('label', { for: `cv-${name}` }, label),
      h('input', {
        id: `cv-${name}`,
        name,
        type: 'password',
        required: true,
        autocomplete,
        minlength: name === 'senha' ? MIN_PASSWORD : null,
      }),
    );
  }

  function trancada() {
    const rows = ctx.repo.all('conversas').sort(porMaisRecente);
    if (!rows.length) return formularioNova();
    return formularioAbrir(rows);
  }

  function chat() {
    const mensagens = aberta.mensagens;
    const emRisco = conversaEmRisco(mensagens);
    const ligado = Boolean(api());
    const ultima = mensagens[mensagens.length - 1];
    const podeTentar = Boolean(erro) && ultima && ultima.papel === 'utilizador' && !aEnviar;

    const caixa = h('textarea', {
      id: 'cv-mensagem',
      name: 'texto',
      rows: 4,
      maxlength: MAX_TEXTO,
      placeholder: 'Escreve aqui o que te apetecer. Ninguém mais lê isto.',
      'aria-label': 'A tua mensagem',
      value: rascunho,
      oninput: (e) => {
        rascunho = e.target.value;
        drafts.set('conversa', rascunho);
        enviar.disabled = !rascunho.trim() || aEnviar;
      },
      onkeydown: (e) => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          enviar.click();
        }
      },
    });
    const enviar = h(
      'button.btn.primary',
      {
        type: 'button',
        disabled: !rascunho.trim() || aEnviar,
        onclick: () => enviarMensagem(),
      },
      aEnviar ? 'A enviar…' : 'Enviar',
    );

    return h(
      'div.conversa',
      {},
      h(
        'div.conversa-topo',
        {},
        button('As minhas conversas', () => {
          vista = 'lista';
          paint();
        }),
        button('Trancar', () => {
          sessao.password = '';
          aberta = null;
          rascunho = '';
          erro = '';
          paint();
        }),
      ),
      mensagens.length
        ? h(
            'ol.falas',
            { 'aria-live': 'polite' },
            mensagens.map((m) =>
              h(
                `li.fala.${m.papel === 'utilizador' ? 'minha' : 'acompanhante'}`,
                {},
                h('p', {}, m.texto),
                h('small', {}, dataCurta(m.em)),
              ),
            ),
          )
        : empty(
            'Ainda não há nada escrito. Podes começar pelo que te trouxe aqui, ou por um dia que não te sai da cabeça.',
          ),
      !ligado &&
        h(
          'p.warning.conexao',
          {},
          'O acompanhante responde a partir do servidor: liga a tua conta em Os meus dados → Sincronização. ',
          'O que já escreveste fica guardado no envelope e é respondido assim que ligares. ',
          h('a', { href: hashFor('dados') }, 'Ligar a conta'),
        ),
      emRisco && blocoDeApoio(),
      aEnviar && h('p.hint.status', { role: 'status' }, 'O acompanhante está a escrever…'),
      erro && h('p.form-error', { role: 'alert' }, erro),
      podeTentar &&
        h(
          'p.actions',
          {},
          h(
            'button.btn',
            {
              type: 'button',
              onclick: () => pedirResposta(),
            },
            'Tentar outra vez',
          ),
        ),
      h(
        'div.composer',
        {},
        h('label', { for: 'cv-mensagem' }, 'A tua mensagem'),
        caixa,
        h(
          'div.actions',
          {},
          enviar,
          h(
            'span.hint',
            {},
            ligado
              ? `${rascunho.length}/${MAX_TEXTO}`
              : 'Liga a conta para o acompanhante responder.',
          ),
        ),
      ),
    );
  }

  function blocoDeApoio() {
    return h(
      'aside.apoio',
      { role: 'note' },
      h('p', {}, h('strong', {}, APOIO.titulo)),
      h(
        'ul',
        {},
        APOIO.linhas.map(([nome, numero]) =>
          h(
            'li',
            {},
            `${nome}: `,
            h('a', { href: `tel:${numero.replace(/[^\d+]/g, '')}` }, numero),
          ),
        ),
      ),
      h('p', {}, APOIO.resto),
    );
  }

  function lista() {
    const rows = ctx.repo.all('conversas').sort(porMaisRecente);
    return h(
      'div',
      {},
      h(
        'div.actions',
        {},
        h(
          'button.btn.primary',
          {
            type: 'button',
            onclick: () => {
              aberta = novaConversa();
              rascunho = '';
              erro = '';
              vista = 'chat';
              paint();
            },
          },
          'Conversa nova',
        ),
        button('Voltar à conversa', () => {
          vista = 'chat';
          paint();
        }),
      ),
      rows.length
        ? h(
            'ul.records',
            {},
            rows.map((row) =>
              h(
                'li',
                {},
                h('strong', {}, `Conversa de ${dataCurta(row.createdAt)}`),
                h(
                  'p.meta',
                  {},
                  h('span', {}, `${row.count} mensagens`),
                  h('span', {}, `última em ${dataCurta(row.lastAt)}`),
                ),
                h(
                  'div.actions',
                  {},
                  h(
                    'button.btn.small',
                    {
                      type: 'button',
                      onclick: async () => {
                        try {
                          aberta = await abrirConversa(row, sessao.password);
                          vista = 'chat';
                          erro = '';
                          paint();
                        } catch (error) {
                          toast(explicarErroDeConversa(error), 'error');
                        }
                      },
                    },
                    'Abrir',
                  ),
                  h(
                    'button.btn.small.danger',
                    {
                      type: 'button',
                      onclick: async () => {
                        const texto = 'Sai do dispositivo e não há como voltar a abri-la.';
                        if (!(await confirmAction('Apagar esta conversa?', texto, 'Apagar')))
                          return;
                        await ctx.repo.commit({ remove: [['conversas', row.id]] });
                        if (aberta && aberta.id === row.id) aberta = null;
                        toast('Conversa apagada.');
                        paint();
                      },
                    },
                    'Apagar',
                  ),
                ),
              ),
            ),
          )
        : empty('Ainda não há conversas guardadas.'),
    );
  }

  async function guardar() {
    const row = await selarConversa(aberta, sessao.password);
    await ctx.repo.commit({ put: [['conversas', row]] });
  }

  async function pedirResposta() {
    const cliente = api();
    if (!cliente) {
      erro =
        'Para o acompanhante responder, liga a conta ao servidor em Os meus dados → Sincronização. O que escreveste fica guardado.';
      aEnviar = false;
      paint();
      return;
    }
    aEnviar = true;
    erro = '';
    paint();
    try {
      const { resposta } = await cliente.conversar({ mensagens: paraEnviar(aberta) });
      aberta = acrescentar(aberta, 'acompanhante', resposta);
      await guardar();
    } catch (error) {
      erro = `${explicarErroDeConversa(error)} A tua mensagem ficou guardada.`;
    } finally {
      aEnviar = false;
      paint();
    }
  }

  async function enviarMensagem() {
    if (aEnviar) return;
    const texto = rascunho.trim();
    if (!texto) return;
    if (aberta.mensagens.length >= MAX_MENSAGENS) {
      erro =
        'Esta conversa chegou ao limite de mensagens. Começa uma conversa nova para continuar — esta fica guardada.';
      paint();
      return;
    }
    aberta = acrescentar(aberta, 'utilizador', texto);
    rascunho = '';
    drafts.delete('conversa');
    erro = '';
    aEnviar = true;
    paint();
    try {
      // Guarda primeiro: se a resposta falhar, o que foi escrito não se perde.
      await guardar();
    } catch (error) {
      erro = `Não consegui guardar a conversa: ${error.message}`;
      aEnviar = false;
      paint();
      return;
    }
    await pedirResposta();
  }

  return raiz;
}
