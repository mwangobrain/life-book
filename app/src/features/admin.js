/** Painel de administração da camada comercial (§15): pedidos, pacotes, contas e definições. */
import { h } from '../ui/dom.js';
import { pageHead } from '../ui/components.js';
import { field, form } from '../ui/forms.js';
import { confirmAction, dialog, toast } from '../ui/feedback.js';
import { createApi, normalizeServerUrl } from '../services/api.js';
import { formatDateTime } from '../core/dates.js';

export const ESTADOS = Object.freeze({
  pedido: 'Pedido',
  comprovativo_recebido: 'Comprovativo recebido',
  pago: 'Pago',
  aprovado: 'Aprovado',
  entregue: 'Entregue',
  recusado: 'Recusado',
});

const ESTADO_ORDEM = [
  'pedido',
  'comprovativo_recebido',
  'pago',
  'aprovado',
  'entregue',
  'recusado',
];

export function estadoLabel(estado) {
  return ESTADOS[estado] || estado || '';
}

/** Bytes legíveis (KB/MB/GB), como o admin os lê. */
export function formatBytes(bytes) {
  const valor = Number(bytes) || 0;
  if (valor <= 0) return '0 MB';
  if (valor < 1024 * 1024) return `${Math.max(1, Math.round(valor / 1024))} KB`;
  if (valor < 1024 ** 3) return `${(valor / (1024 * 1024)).toFixed(1)} MB`;
  return `${(valor / 1024 ** 3).toFixed(2)} GB`;
}

/** Consumo em percentagem do pacote (0–100), ou null sem quota. */
export function percentagem(usado, quota) {
  if (!Number.isInteger(quota) || quota <= 0) return null;
  return Math.min(100, Math.round(((Number(usado) || 0) / quota) * 100));
}

/** '25,00' ou '25.00' em euros → 2500 cêntimos. Vazio → 0 (a combinar). */
export function precoParaCentavos(texto) {
  const limpo = String(texto ?? '')
    .replace(/[^\d.,-]/g, '')
    .replace(/\.(?=\d{3}\b)/g, '')
    .replace(',', '.');
  if (!limpo) return 0;
  const valor = Number.parseFloat(limpo);
  if (!Number.isFinite(valor) || valor < 0) return 0;
  return Math.round(valor * 100);
}

export function centavosParaPreco(centavos) {
  const valor = Number(centavos) || 0;
  return (valor / 100).toFixed(2).replace('.', ',');
}

async function apiFor(ctx) {
  if (ctx.adminApi) return ctx.adminApi;
  const sessao = await ctx.repo.device('admin');
  if (!sessao || !sessao.baseUrl || !sessao.tokens) return null;
  const fetchFn = ctx.fetchFn;
  const api = createApi({
    baseUrl: sessao.baseUrl,
    ...(fetchFn ? { fetchFn } : {}),
    getTokens: async () => ((await ctx.repo.device('admin')) || {}).tokens || null,
    setTokens: async (tokens) => {
      const atual = await ctx.repo.device('admin');
      if (atual) await ctx.repo.setDevice('admin', { ...atual, tokens });
    },
  });
  return api;
}

const pill = (estado) => h(`span.pill.pill--${estado}`, {}, estadoLabel(estado));

function tabela(legenda, colunas, linhas) {
  return h(
    'div.tabela-envolvente',
    {},
    h(
      'table.tabela',
      {},
      h('caption.sr-only', {}, legenda),
      h(
        'thead',
        {},
        h(
          'tr',
          {},
          colunas.map((c) => h('th', { scope: 'col' }, c)),
        ),
      ),
      h('tbody', {}, linhas),
    ),
  );
}

const vazio = (texto) => h('p.empty', {}, texto);

// ---------- entrada ----------

function loginView(ctx, { erro, aoEntrar, server = '' }) {
  const aviso = h('p.form-error', { role: 'alert' }, erro || '');
  return form(
    async (values) => {
      aviso.textContent = '';
      let baseUrl;
      try {
        baseUrl = normalizeServerUrl(values.server);
      } catch (e) {
        aviso.textContent = e.message;
        return;
      }
      const api = createApi({ baseUrl, ...(ctx.fetchFn ? { fetchFn: ctx.fetchFn } : {}) });
      const sessao = await api.login({
        email: String(values.email).trim(),
        password: values.password,
      });
      if (!sessao || !sessao.user || sessao.user.role !== 'admin') {
        throw new Error('Esta conta não é de administração.');
      }
      await ctx.repo.setDevice('admin', {
        baseUrl,
        tokens: { accessToken: sessao.accessToken, refreshToken: sessao.refreshToken },
        email: sessao.user.email,
        mustChangePassword: Boolean(sessao.user.mustChangePassword),
      });
      await aoEntrar();
    },
    { class: 'sheet', submit: 'Entrar' },
    field('Endereço do servidor', {
      name: 'server',
      type: 'url',
      required: true,
      value: server,
      hint: 'O mesmo endereço que a app usa para sincronizar.',
    }),
    field('Email de administração', {
      name: 'email',
      type: 'email',
      required: true,
      autocomplete: 'username',
    }),
    field('Palavra-passe', {
      name: 'password',
      type: 'password',
      required: true,
      autocomplete: 'current-password',
    }),
    aviso,
  );
}

// ---------- pedidos ----------

async function pedidoDetalhe(ctx, api, id, voltar) {
  const pedido = await api.adminRequest(id);
  const acoes = h('div.actions');
  const resultado = h('div');

  const mostrarMensagem = (titulo, mensagem) =>
    dialog(titulo, (close) => [
      h('p', {}, 'Copia esta mensagem e envia-a ao cliente:'),
      h('pre.mensagem', {}, mensagem),
      h(
        'div.actions',
        {},
        h('button.btn', { type: 'button', onclick: () => close(null) }, 'Fechar'),
      ),
    ]);

  acoes.append(
    ...(['pedido', 'comprovativo_recebido'].includes(pedido.estado)
      ? [
          h(
            'button.btn',
            {
              type: 'button',
              'data-acao': 'pagar',
              onclick: async () => {
                await api.adminPay(id);
                toast('Pagamento confirmado.');
                await voltar(id);
              },
            },
            'Confirmar pagamento',
          ),
        ]
      : []),
    ...(['pedido', 'comprovativo_recebido', 'pago'].includes(pedido.estado)
      ? [
          h(
            'button.btn.primary',
            {
              type: 'button',
              'data-acao': 'aprovar',
              onclick: async () => {
                const ok = await confirmAction(
                  'Aprovar este pedido?',
                  'Cria a conta com a quota do pacote, emite o código de licença e envia as credenciais para o email do pedido.',
                  'Aprovar',
                );
                if (!ok) return;
                const resposta = await api.adminApprove(id);
                if (resposta.entrega && resposta.entrega.mensagem) {
                  await mostrarMensagem('Entrega por enviar', resposta.entrega.mensagem);
                } else {
                  toast('Pedido aprovado e credenciais enviadas.');
                }
                await voltar(id);
              },
            },
            'Aprovar',
          ),
        ]
      : []),
    ...(pedido.estado === 'aprovado'
      ? [
          h(
            'button.btn',
            {
              type: 'button',
              'data-acao': 'reenviar',
              onclick: async () => {
                await api.adminResend(id);
                toast('Credenciais reenviadas.');
                await voltar(id);
              },
            },
            'Reenviar credenciais',
          ),
        ]
      : []),
    ...(!['aprovado', 'entregue', 'recusado'].includes(pedido.estado)
      ? [
          h(
            'button.btn.danger',
            {
              type: 'button',
              'data-acao': 'recusar',
              onclick: async () => {
                const nota = await dialog('Recusar o pedido', (close) => {
                  const campo = h('textarea', { rows: '3', maxlength: '500', required: true });
                  return [
                    h('p', {}, 'O motivo fica registado no pedido e na auditoria.'),
                    h('div.field', {}, h('label', {}, 'Motivo da recusa'), campo),
                    h(
                      'div.actions',
                      {},
                      h(
                        'button.btn.danger',
                        { type: 'button', onclick: () => close(campo.value.trim()) },
                        'Recusar',
                      ),
                      h('button.btn', { type: 'button', onclick: () => close(null) }, 'Voltar'),
                    ),
                  ];
                });
                if (!nota || nota.length < 3) return;
                await api.adminReject(id, nota);
                toast('Pedido recusado.');
                await voltar(id);
              },
            },
            'Recusar',
          ),
        ]
      : []),
    ...(pedido.comprovativo
      ? [
          h(
            'button.btn.quiet',
            {
              type: 'button',
              'data-acao': 'comprovativo',
              onclick: async () => {
                const blob = await api.adminProof(id);
                if (typeof URL === 'undefined' || !URL.createObjectURL) {
                  toast('Este browser não consegue abrir o comprovativo.');
                  return;
                }
                const url = URL.createObjectURL(blob);
                window.open(url, '_blank', 'noopener');
                setTimeout(() => URL.revokeObjectURL(url), 60000);
              },
            },
            'Abrir comprovativo',
          ),
        ]
      : []),
  );

  const linha = (rotulo, valor) =>
    h('div.dado', {}, h('dt', {}, rotulo), h('dd', {}, valor ?? '—'));

  return h(
    'div.detalhe',
    {},
    h(
      'header.page-head',
      {},
      h('button.btn.small', { type: 'button', onclick: () => voltar(null) }, '← Pedidos'),
      h('h1', { tabindex: '-1' }, pedido.referencia),
      h(
        'p.lead',
        {},
        `${pedido.nome} · ${pedido.pacote.nome} (${pedido.pacote.gb} GB) · ${pedido.livro}`,
      ),
    ),
    h(
      'section.sheet',
      {},
      h('h2', {}, 'Pedido'),
      h(
        'dl.dados-lista',
        {},
        linha('Estado', pill(pedido.estado)),
        linha('Email', pedido.email),
        linha('Telefone', pedido.telefone),
        linha('Localidade', `${pedido.cidade}, ${pedido.pais}`),
        linha('Criado', formatDateTime(pedido.criadoEm)),
        ...(pedido.notaRecusa ? [linha('Nota de recusa', pedido.notaRecusa)] : []),
      ),
    ),
    h(
      'section.sheet',
      {},
      h('h2', {}, 'Comprovativo e entrega'),
      h(
        'p',
        {},
        pedido.comprovativo
          ? `Recebido a ${formatDateTime(pedido.comprovativo.recebidoEm)} · ${formatBytes(pedido.comprovativo.bytes)} · ${pedido.comprovativo.mime}`
          : 'Ainda sem comprovativo.',
      ),
      h(
        'p',
        {},
        `Entrega: ${pedido.entrega.estado === 'enviado' ? 'enviada por email' : pedido.entrega.estado === 'por_enviar' ? 'por enviar' : '—'}`,
      ),
      ...(pedido.entrega.mensagem ? [h('pre.mensagem', {}, pedido.entrega.mensagem)] : []),
    ),
    acoes,
    resultado,
  );
}

async function pedidosView(ctx, api, aoAbrir) {
  const filtro = { estado: '', q: '' };
  const caixa = h('div');
  const lista = h('div');
  const desenhar = async () => {
    const query = new URLSearchParams();
    if (filtro.estado) query.set('estado', filtro.estado);
    if (filtro.q) query.set('q', filtro.q);
    const texto = query.toString();
    const dados = await api.adminRequests(texto ? `?${texto}` : '');
    lista.replaceChildren(
      dados.requests.length
        ? tabela(
            'Pedidos de licença',
            ['Referência', 'Nome', 'Pacote', 'Estado', 'Comprovativo', 'Criado', ''],
            dados.requests.map((pedido) =>
              h(
                'tr',
                { 'data-referencia': pedido.referencia },
                h('td', {}, h('strong', {}, pedido.referencia)),
                h('td', {}, pedido.nome),
                h('td', {}, `${pedido.pacote.nome} · ${pedido.pacote.gb} GB`),
                h('td', {}, pill(pedido.estado)),
                h('td', {}, pedido.comprovativo ? 'Sim' : 'Não'),
                h('td', {}, formatDateTime(pedido.criadoEm)),
                h(
                  'td',
                  {},
                  h(
                    'button.btn.small',
                    { type: 'button', 'data-acao': 'abrir', onclick: () => aoAbrir(pedido.id) },
                    'Abrir',
                  ),
                ),
              ),
            ),
          )
        : vazio('Ainda não há pedidos com este filtro.'),
    );
  };

  const filtros = h(
    'div.filtros',
    {},
    h(
      'div.field',
      {},
      h('label', { for: 'filtro-estado' }, 'Estado'),
      h(
        'select',
        {
          id: 'filtro-estado',
          onchange: async (e) => {
            filtro.estado = e.target.value;
            await desenhar();
          },
        },
        h('option', { value: '' }, 'Todos'),
        ESTADO_ORDEM.map((estado) => h('option', { value: estado }, estadoLabel(estado))),
      ),
    ),
    h(
      'div.field',
      {},
      h('label', { for: 'filtro-q' }, 'Procurar'),
      h('input', {
        id: 'filtro-q',
        type: 'search',
        placeholder: 'Referência, nome, email ou livro',
        oninput: (e) => {
          filtro.q = e.target.value.trim();
        },
        onchange: desenhar,
      }),
    ),
    h('button.btn.quiet', { type: 'button', onclick: desenhar }, 'Atualizar'),
  );

  caixa.append(filtros, lista);
  const pinta = async () => {
    lista.replaceChildren(vazio('A carregar pedidos…'));
    try {
      await desenhar();
    } catch (erro) {
      lista.replaceChildren(h('p.form-error', {}, erro.message));
    }
  };
  await pinta();
  return caixa;
}

// ---------- pacotes ----------

async function pacotesView(api) {
  const lista = h('div');
  const desenhar = async () => {
    const pacotes = await api.adminPackages();
    lista.replaceChildren(
      pacotes.length
        ? tabela(
            'Pacotes',
            ['Nome', 'GB', 'Anual', 'Mensal', 'Ativo', ''],
            pacotes.map((pacote) =>
              h(
                'tr',
                { 'data-pacote': pacote.id },
                h('td', {}, pacote.nome),
                h('td', {}, String(pacote.gb)),
                h(
                  'td',
                  {},
                  pacote.precoAnualCentavos
                    ? `${centavosParaPreco(pacote.precoAnualCentavos)} ${pacote.moeda}`
                    : 'A combinar',
                ),
                h(
                  'td',
                  {},
                  pacote.precoMensalCentavos
                    ? `${centavosParaPreco(pacote.precoMensalCentavos)} ${pacote.moeda}`
                    : '—',
                ),
                h('td', {}, pacote.ativo ? 'Sim' : 'Não'),
                h(
                  'td',
                  {},
                  h(
                    'button.btn.small',
                    {
                      type: 'button',
                      'data-acao': 'editar-pacote',
                      onclick: async () => {
                        const valores = await dialog('Editar pacote', (close) => {
                          const nome = h('input', {
                            value: pacote.nome,
                            required: true,
                            maxlength: '60',
                          });
                          const gb = h('input', {
                            type: 'number',
                            min: '1',
                            max: '1000',
                            value: String(pacote.gb),
                          });
                          const preco = h('input', {
                            value: centavosParaPreco(pacote.precoAnualCentavos),
                          });
                          const mensal = h('input', {
                            value: centavosParaPreco(pacote.precoMensalCentavos),
                          });
                          return [
                            h('div.field', {}, h('label', {}, 'Nome'), nome),
                            h('div.field', {}, h('label', {}, 'GB de sincronização'), gb),
                            h('div.field', {}, h('label', {}, 'Preço anual (kwanza)'), preco),
                            h(
                              'div.field',
                              {},
                              h('label', {}, 'Preço mensal (kwanza)'),
                              mensal,
                              h('p.hint', {}, 'Vazio = anual a dividir por doze, mais 10%.'),
                            ),
                            h(
                              'div.actions',
                              {},
                              h(
                                'button.btn.primary',
                                {
                                  type: 'button',
                                  onclick: () =>
                                    close({
                                      nome: nome.value.trim(),
                                      gb: Number.parseInt(gb.value, 10),
                                      precoAnualCentavos: precoParaCentavos(preco.value),
                                      precoMensalCentavos: mensal.value.trim()
                                        ? precoParaCentavos(mensal.value)
                                        : undefined,
                                    }),
                                },
                                'Guardar',
                              ),
                              h(
                                'button.btn',
                                { type: 'button', onclick: () => close(null) },
                                'Cancelar',
                              ),
                            ),
                          ];
                        });
                        if (!valores) return;
                        await api.adminUpdatePackage(pacote.id, valores);
                        toast('Pacote atualizado.');
                        await desenhar();
                      },
                    },
                    'Editar',
                  ),
                  h(
                    'button.btn.small',
                    {
                      type: 'button',
                      'data-acao': 'alternar-pacote',
                      onclick: async () => {
                        await api.adminUpdatePackage(pacote.id, { ativo: !pacote.ativo });
                        toast(
                          pacote.ativo ? 'Pacote retirado do site.' : 'Pacote publicado no site.',
                        );
                        await desenhar();
                      },
                    },
                    pacote.ativo ? 'Retirar' : 'Publicar',
                  ),
                  h(
                    'button.btn.small.danger',
                    {
                      type: 'button',
                      'data-acao': 'remover-pacote',
                      onclick: async () => {
                        if (
                          !(await confirmAction(
                            'Remover este pacote?',
                            'Os pedidos antigos guardam o pacote que tinham.',
                            'Remover',
                          ))
                        )
                          return;
                        await api.adminDeletePackage(pacote.id);
                        toast('Pacote removido.');
                        await desenhar();
                      },
                    },
                    'Remover',
                  ),
                ),
              ),
            ),
          )
        : vazio('Ainda não há pacotes.'),
    );
  };

  const novo = form(
    async (values) => {
      await api.adminCreatePackage({
        nome: String(values.nome).trim(),
        gb: Number.parseInt(values.gb, 10),
        precoAnualCentavos: precoParaCentavos(values.preco),
        moeda: values.moeda || 'AOA',
        ativo: true,
      });
      toast('Pacote criado.');
      await desenhar();
    },
    { class: 'sheet', submit: 'Criar pacote' },
    h('h2', {}, 'Novo pacote'),
    field('Nome', { name: 'nome', required: true, maxlength: '60' }),
    field('Espaço em GB', {
      name: 'gb',
      type: 'number',
      min: '1',
      max: '1000',
      required: true,
      value: '5',
    }),
    field('Preço anual (kwanza)', {
      name: 'preco',
      required: false,
      hint: 'Deixa vazio para «a combinar». O mensal é calculado a partir deste.',
    }),
    field('Moeda', { name: 'moeda', value: 'AOA', maxlength: '3', required: true }),
  );

  await desenhar();
  return h('div', {}, lista, novo);
}

// ---------- contas ----------

async function contasView(api) {
  const lista = h('div');
  const desenhar = async () => {
    const dados = await api.adminAccounts();
    lista.replaceChildren(
      dados.accounts.length
        ? tabela(
            'Contas',
            ['Email', 'Pacote', 'Quota', 'Ocupado', '', ''],
            dados.accounts.map((conta) => {
              const pct = percentagem(conta.consumoBytes, conta.quotaBytes);
              return h(
                'tr',
                { 'data-conta': conta.id },
                h('td', {}, conta.email),
                h('td', {}, conta.pacoteGb ? `${conta.pacoteGb} GB` : '—'),
                h(
                  'td',
                  {},
                  Number.isInteger(conta.quotaBytes) ? formatBytes(conta.quotaBytes) : 'Sem limite',
                ),
                h(
                  'td',
                  {},
                  `${formatBytes(conta.consumoBytes)}${pct === null ? '' : ` · ${pct}%`}`,
                  pct !== null && pct >= 90 ? h('span.warning', {}, ' Cheio') : null,
                ),
                h(
                  'td',
                  {},
                  h(
                    'button.btn.small',
                    {
                      type: 'button',
                      'data-acao': 'quota',
                      onclick: async () => {
                        const gb = await dialog('Alterar quota', (close) => {
                          const campo = h('input', {
                            type: 'number',
                            min: '1',
                            max: '1000',
                            value: conta.quotaBytes
                              ? String(Math.round(conta.quotaBytes / 1024 ** 3))
                              : '',
                          });
                          return [
                            h('p', {}, 'Espaço de sincronização permitido, em GB.'),
                            h('div.field', {}, h('label', {}, 'GB'), campo),
                            h(
                              'div.actions',
                              {},
                              h(
                                'button.btn.primary',
                                {
                                  type: 'button',
                                  onclick: () => close(Number.parseInt(campo.value, 10)),
                                },
                                'Guardar',
                              ),
                              h(
                                'button.btn',
                                { type: 'button', onclick: () => close(null) },
                                'Cancelar',
                              ),
                            ),
                          ];
                        });
                        if (!gb) return;
                        await api.adminSetQuota(conta.id, gb * 1024 ** 3);
                        toast('Quota atualizada.');
                        await desenhar();
                      },
                    },
                    'Quota',
                  ),
                ),
                h(
                  'td',
                  {},
                  h(
                    'button.btn.small',
                    {
                      type: 'button',
                      'data-acao': 'repor',
                      onclick: async () => {
                        const ok = await confirmAction(
                          'Repor a palavra-passe?',
                          'Geramos uma palavra-passe temporária e enviamos para o email da conta. O conteúdo do livro continua cifrado e não é lido.',
                          'Repor',
                        );
                        if (!ok) return;
                        const resposta = await api.adminResetPassword(conta.id);
                        if (resposta.entrega.mensagem) {
                          await dialog('Entrega por enviar', (close) => [
                            h('pre.mensagem', {}, resposta.entrega.mensagem),
                            h(
                              'div.actions',
                              {},
                              h(
                                'button.btn',
                                { type: 'button', onclick: () => close(null) },
                                'Fechar',
                              ),
                            ),
                          ]);
                        } else {
                          toast('Palavra-passe reposta e enviada.');
                        }
                      },
                    },
                    'Repor palavra-passe',
                  ),
                ),
              );
            }),
          )
        : vazio('Ainda não há contas com pacote.'),
    );
  };
  lista.replaceChildren(vazio('A carregar contas…'));
  await desenhar();
  return lista;
}

// ---------- definições ----------

async function definicoesView(api) {
  const atuais = await api.adminSettings();
  const aviso = h('p.hint', {}, 'Estes dados aparecem no site e no recibo do pedido.');
  return h(
    'div',
    {},
    form(
      async (values) => {
        const guardado = await api.adminUpdateSettings({
          pagamento: {
            iban: values.iban,
            entidade: values.entidade,
            titular: values.titular,
            nota: values.nota,
          },
          referencia: { prefixo: values.prefixo },
        });
        aviso.textContent = `Guardado. As próximas referências usam ${guardado.referencia.prefixo}-ANO-SEQUÊNCIA.`;
        toast('Definições guardadas.');
      },
      { class: 'sheet', submit: 'Guardar definições' },
      h('h2', {}, 'Dados de pagamento'),
      field('IBAN', { name: 'iban', value: atuais.pagamento.iban, maxlength: '60' }),
      field('Entidade', { name: 'entidade', value: atuais.pagamento.entidade, maxlength: '20' }),
      field('Titular', { name: 'titular', value: atuais.pagamento.titular, maxlength: '120' }),
      field('Nota para o cliente', {
        name: 'nota',
        as: 'textarea',
        rows: '2',
        value: atuais.pagamento.nota,
        maxlength: '200',
      }),
      h('h2', {}, 'Referência de pagamento'),
      field('Prefixo', {
        name: 'prefixo',
        value: atuais.referencia.prefixo,
        maxlength: '8',
        hint: 'Letras e números. A referência fica PREFIXO-ANO-SEQUÊNCIA.',
      }),
      aviso,
    ),
  );
}

// ---------- auditoria ----------

async function auditoriaView(api) {
  const lista = h('div');
  const dados = await api.adminAudit('?limit=100');
  lista.replaceChildren(
    dados.entries.length
      ? tabela(
          'Auditoria',
          ['Quando', 'Ação', 'Alvo', 'Detalhe'],
          dados.entries.map((entrada) =>
            h(
              'tr',
              {},
              h('td', {}, formatDateTime(entrada.criadoEm)),
              h('td', {}, entrada.acao),
              h(
                'td',
                {},
                `${entrada.alvoTipo || '—'}${entrada.alvoId ? ` ${entrada.alvoId}` : ''}`,
              ),
              h(
                'td',
                {},
                Object.keys(entrada.detalhe || {}).length ? JSON.stringify(entrada.detalhe) : '—',
              ),
            ),
          ),
        )
      : vazio('Ainda não há ações registadas.'),
  );
  return lista;
}

// ---------- moldura ----------

const ABAS = [
  ['pedidos', 'Pedidos'],
  ['pacotes', 'Pacotes'],
  ['contas', 'Contas'],
  ['definicoes', 'Definições'],
  ['auditoria', 'Auditoria'],
];

export async function render(ctx) {
  const raiz = h('div');
  let aba = 'pedidos';
  let pedidoAberto = null;

  const sessao = async () =>
    ctx.adminApi ? { email: ctx.adminEmail || 'admin', baseUrl: '' } : ctx.repo.device('admin');

  const sair = async () => {
    await ctx.repo.setDevice('admin', null);
    await desenhar();
  };

  async function desenhar() {
    const atual = await sessao();
    raiz.replaceChildren();
    if (!atual) {
      const sync = ctx.sync && typeof ctx.sync.config === 'function' ? ctx.sync.config() : null;
      raiz.append(
        pageHead('Administração', 'Pedidos, pacotes, contas e auditoria do O Livro Vivo.'),
        loginView(ctx, { aoEntrar: desenhar, server: (sync && sync.baseUrl) || '' }),
      );
      return;
    }
    const api = await apiFor(ctx);
    if (!api) {
      raiz.append(
        pageHead('Administração', 'A sessão de administração terminou.'),
        vazio('Entra outra vez.'),
      );
      raiz.append(h('button.btn', { type: 'button', onclick: sair }, 'Entrar outra vez'));
      return;
    }

    const conteudo = h('div', { 'aria-live': 'polite' });
    const barra = h(
      'nav.abas',
      { 'aria-label': 'Secções da administração' },
      ABAS.map(([id, rotulo]) =>
        h(
          'button.btn.small',
          {
            type: 'button',
            'aria-current': id === aba ? 'page' : null,
            'data-aba': id,
            onclick: async () => {
              aba = id;
              pedidoAberto = null;
              await desenhar();
            },
          },
          rotulo,
        ),
      ),
      h('span.espaco'),
      h('span.meta', {}, atual.email || ''),
      h(
        'button.btn.small.quiet',
        { type: 'button', title: 'Termina a sessão de administração', onclick: sair },
        'Sair',
      ),
    );

    raiz.append(
      pageHead('Administração', 'Só metadados: o conteúdo dos clientes nunca chega aqui.'),
      barra,
      conteudo,
    );
    conteudo.append(vazio('A carregar…'));

    const abrirPedido = async (id) => {
      pedidoAberto = id;
      conteudo.replaceChildren(vazio('A carregar pedido…'));
      try {
        const detalhe = await pedidoDetalhe(ctx, api, id, async (voltarPara) => {
          if (voltarPara) {
            await abrirPedido(voltarPara);
            return;
          }
          pedidoAberto = null;
          await desenhar();
        });
        conteudo.replaceChildren(detalhe);
        const titulo = detalhe.querySelector('h1');
        if (titulo) titulo.focus();
      } catch (erro) {
        conteudo.replaceChildren(h('p.form-error', {}, erro.message));
      }
    };

    try {
      if (aba === 'pedidos') {
        if (pedidoAberto) {
          await abrirPedido(pedidoAberto);
          return;
        }
        conteudo.replaceChildren(await pedidosView(ctx, api, abrirPedido));
      } else if (aba === 'pacotes') {
        conteudo.replaceChildren(await pacotesView(api));
      } else if (aba === 'contas') {
        conteudo.replaceChildren(await contasView(api));
      } else if (aba === 'definicoes') {
        conteudo.replaceChildren(await definicoesView(api));
      } else {
        conteudo.replaceChildren(await auditoriaView(api));
      }
    } catch (erro) {
      conteudo.replaceChildren(h('p.form-error', {}, erro.message));
    }
  }

  await desenhar();
  return raiz;
}
