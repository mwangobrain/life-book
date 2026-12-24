/**
 * Vida Digital: procura o nome na internet, guarda os achados e deixa marcá-los.
 *
 * A pesquisa é feita pelo servidor (Tavily + Gemini, contrato §12); sem conta ligada
 * ou sem ligação não se pesquisa nada nem se inventa nada — mostra-se o que está
 * guardado e diz-se o que falta.
 */
import { h, live } from '../ui/dom.js';
import { pageHead, honesty, empty, linkButton } from '../ui/components.js';
import { field, form, checkbox, button } from '../ui/forms.js';
import { confirmAction, toast } from '../ui/feedback.js';
import { VIDA_STATUS } from '../core/constants.js';
import {
  buildContext,
  countVerdicts,
  findingFromServer,
  groupFindings,
  searchFromServer,
  searchReadiness,
} from '../core/vida.js';
import { plural } from '../core/text.js';
import { formatDate, formatDateTime } from '../core/dates.js';
import { NetworkError, ApiError } from '../services/api.js';
import { sourcesPanel } from './vida-fontes.js';

const FILTROS = [['todos', 'Todos'], ['porMarcar', 'Por marcar'], ...Object.entries(VIDA_STATUS)];

/** Mensagem para o utilizador a partir do erro da API. */
function explain(error) {
  if (error instanceof ApiError && error.code === 'vida_unavailable') {
    const missing = (error.details && error.details.missing) || [];
    return `O servidor ainda não tem as chaves da pesquisa${missing.length ? ` (${missing.join(' e ')})` : ''}. Sem elas não há resultados — pede a quem gere o servidor para as configurar.`;
  }
  if (error instanceof ApiError && error.code === 'provider_error') {
    return 'Os serviços de pesquisa não responderam agora. Tenta outra vez daqui a pouco.';
  }
  if (error instanceof ApiError && error.code === 'provider_timeout') {
    return 'A pesquisa demorou demasiado tempo. Tenta outra vez.';
  }
  if (error instanceof ApiError && error.status === 429) {
    return 'Fizeste demasiadas pesquisas seguidas. Espera uns minutos e tenta outra vez.';
  }
  if (error instanceof NetworkError) {
    return 'Não consegui falar com o servidor. O que já está guardado continua aqui; a pesquisa nova espera pela ligação.';
  }
  return error.message || 'Não foi possível concluir a pesquisa.';
}

const isOnline = () => navigator.onLine !== false;

export function render(ctx) {
  const profile = ctx.repo.profile();
  const api = () => ctx.sync.api();
  let currentId = null;
  let filtro = 'todos';

  const searches = () =>
    ctx.repo
      .all('vidaSearches')
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const findingsOf = (id) => ctx.repo.all('vidaFindings').filter((f) => f.searchId === id);

  const guardar = (search, findings) =>
    ctx.repo.commit({
      put: [['vidaSearches', search], ...findings.map((f) => ['vidaFindings', f])],
    });

  const status = h('p.meta', { role: 'status', 'aria-live': 'polite' });

  /** Botões de veredicto de um achado. */
  function verdicts(finding) {
    return h(
      'div.actions.verdicts',
      {},
      Object.entries(VIDA_STATUS).map(([id, label]) =>
        h(
          'button.btn.small',
          {
            type: 'button',
            'aria-pressed': String(finding.veredicto === id),
            onclick: () => marcar(finding, finding.veredicto === id ? '' : id),
          },
          label,
        ),
      ),
    );
  }

  async function marcar(finding, veredicto) {
    const marcadoEm = veredicto ? new Date().toISOString() : '';
    await ctx.repo.commit({ put: [['vidaFindings', { ...finding, veredicto, marcadoEm }]] });
    const remote = api();
    if (remote && isOnline()) {
      try {
        await remote.vidaSetVerdict(finding.id, veredicto);
      } catch {
        status.textContent = 'Marcação guardada aqui; o servidor recebe-a na próxima ligação.';
      }
    }
    results.refresh();
  }

  // formatDate devolve '' para o que não é data — nesse caso mostra-se o texto original.
  const formatFecha = (value) => formatDate(value) || String(value).slice(0, 40);

  const card = (finding) =>
    h(
      'li.finding',
      {},
      h(
        'div.with-thumb',
        {},
        finding.imagemUrl
          ? h(
              'figure.photo',
              {},
              h('img', {
                src: finding.imagemUrl,
                alt: `Miniatura de ${finding.titulo}`,
                loading: 'lazy',
                referrerpolicy: 'no-referrer',
                onerror: (e) => {
                  const frame = e.target.closest('figure');
                  if (frame) frame.remove();
                },
              }),
            )
          : null,
        h(
          'div',
          {},
          h(
            'h4',
            {},
            finding.url
              ? h(
                  'a',
                  { href: finding.url, target: '_blank', rel: 'noopener noreferrer' },
                  finding.titulo,
                )
              : finding.titulo,
          ),
          h(
            'p.meta',
            {},
            finding.fonte && h('span', {}, finding.fonte),
            finding.dominio && finding.dominio !== finding.fonte && h('span', {}, finding.dominio),
            finding.dataPublicacao && h('span', {}, formatFecha(finding.dataPublicacao)),
            finding.veredicto && h('span', {}, `marcado: ${VIDA_STATUS[finding.veredicto]}`),
          ),
          finding.resumo && h('p', {}, finding.resumo),
          verdicts(finding),
        ),
      ),
    );

  function openSearch(id) {
    currentId = id;
    filtro = 'todos';
    status.textContent = '';
    results.refresh();
  }

  const aCarregar = new Set();

  async function carregar(id) {
    const remote = api();
    if (!remote || !isOnline()) return;
    if (findingsOf(id).length || aCarregar.has(id)) return;
    const existe = searches().some((s) => s.id === id);
    if (!existe) return;
    aCarregar.add(id);
    try {
      const { findings } = await remote.vidaSearchOne(id);
      if (Array.isArray(findings) && findings.length) {
        await ctx.repo.commit({
          put: findings.map((f) => ['vidaFindings', findingFromServer(f, id)]),
        });
      }
    } catch {
      // Sem rede ou servidor em baixo: fica o que está guardado.
    } finally {
      aCarregar.delete(id);
    }
  }

  async function apagar(search) {
    const text = 'Os achados e as marcações desta pesquisa saem do livro. Não há como desfazer.';
    if (!(await confirmAction(`Apagar a pesquisa de “${search.fullName}”?`, text, 'Apagar')))
      return;
    await ctx.repo.commit({
      remove: [
        ['vidaSearches', search.id],
        ...findingsOf(search.id).map((f) => ['vidaFindings', f.id]),
      ],
    });
    const remote = api();
    if (remote && isOnline()) await remote.vidaDeleteSearch(search.id).catch(() => {});
    if (currentId === search.id) currentId = null;
    results.refresh();
    toast('Pesquisa apagada.');
  }

  const listaPesquisas = () => {
    const all = searches();
    if (!all.length) {
      return empty('Ainda não pesquisaste nenhum nome. Escreve-o acima para começar.');
    }
    return [
      h('h2', {}, 'Pesquisas anteriores'),
      h(
        'ul.records',
        {},
        all.map((s) => {
          const counts = countVerdicts(findingsOf(s.id));
          return h(
            'li',
            {},
            h(
              'h3',
              {},
              h(
                'a',
                {
                  href: '#vida-digital',
                  onclick: (e) => {
                    e.preventDefault();
                    openSearch(s.id);
                  },
                },
                s.fullName,
              ),
            ),
            s.context && h('p.meta', {}, s.context),
            h(
              'p.meta',
              {},
              h('span', {}, formatDateTime(s.createdAt)),
              h('span', {}, plural(counts.total, 'achado', 'achados')),
              h('span', {}, `${counts.porMarcar} por marcar`),
            ),
          );
        }),
      ),
    ];
  };

  const detalhe = (search) => {
    const all = findingsOf(search.id);
    if (!all.length) {
      return [
        h('h2', {}, search.fullName),
        empty(
          search.status === 'vazio'
            ? 'Esta pesquisa não encontrou nada. Experimenta o nome completo, como aparece nos documentos.'
            : 'Não há achados guardados neste dispositivo.',
        ),
      ];
    }
    const counts = countVerdicts(all);
    const grupos = groupFindings(all, filtro);
    return [
      h(
        'div.actions',
        {},
        h(
          'button.btn.small.quiet',
          {
            type: 'button',
            onclick: () => {
              currentId = null;
              status.textContent = '';
              results.refresh();
            },
          },
          '← Todas as pesquisas',
        ),
      ),
      h(
        'header.page-head',
        {},
        h('h2', {}, search.fullName),
        search.context && h('p.lead', {}, search.context),
      ),
      h(
        'p.meta',
        { role: 'status' },
        `${plural(counts.total, 'achado', 'achados')}: ${counts.porMarcar} por marcar, ${counts.verdadeiro} verdadeiros, ${counts.especulacao} especulação, ${counts.falso} falsos.`,
      ),
      search.summary && h('p', {}, search.summary),
      search.status === 'parcial' &&
        h(
          'div.warning',
          {},
          h('p', {}, 'A triagem falhou nesta pesquisa: os resumos são só o trecho de cada fonte.'),
        ),
      h(
        'div.chips',
        {},
        FILTROS.map(([id, label]) => {
          const n =
            id === 'todos' ? counts.total : id === 'porMarcar' ? counts.porMarcar : counts[id];
          return h(
            'button.chip',
            {
              type: 'button',
              'aria-pressed': String(filtro === id),
              onclick: () => {
                filtro = id;
                results.refresh();
              },
            },
            h('span', {}, `${label} (${n})`),
          );
        }),
      ),
      ...grupos.map((grupo) =>
        h(
          'section',
          {},
          h('h3', {}, `${grupo.name} (${grupo.items.length})`),
          h('ul.findings', {}, grupo.items.map(card)),
        ),
      ),
      !grupos.length && h('p', {}, 'Nada com este filtro.'),
      h(
        'div.actions',
        {},
        button('Apagar esta pesquisa', () => apagar(search), { kind: 'danger' }),
      ),
    ];
  };

  const results = live(ctx, () => {
    const search = currentId ? searches().find((s) => s.id === currentId) : null;
    if (!search) {
      currentId = null;
      return listaPesquisas();
    }
    if (!findingsOf(search.id).length) carregar(search.id);
    return detalhe(search);
  });

  const notes = live(ctx, () => {
    const ready = searchReadiness({ hasApi: Boolean(api()), online: isOnline() });
    if (ready.ok) return null;
    return h(
      'div.warning',
      {},
      ready.reason === 'sem-conta'
        ? [
            h('p', {}, 'A pesquisa automática precisa de uma conta ligada ao servidor.'),
            linkButton('Ligar a conta em Os meus dados', 'dados', {}, 'primary'),
          ]
        : [
            h(
              'p',
              {},
              'Estás offline: podes reler e marcar o que já está guardado, mas não há pesquisas novas até voltares a ter ligação.',
            ),
          ],
    );
  });

  return h(
    'div',
    {},
    pageHead(
      'Vida digital',
      'Procura o teu nome na internet, guarda o que existe e marca cada achado como verdadeiro, especulação ou falso.',
    ),
    notes,
    form(
      async (values) => {
        const nome = String(values.nome || '').trim();
        if (nome.length < 2) throw new Error('Escreve o nome completo que queres procurar.');
        if (values.consent !== 'on') {
          throw new Error('Marca a confirmação de consentimento para continuar.');
        }
        const remote = api();
        const ready = searchReadiness({ hasApi: Boolean(remote), online: isOnline() });
        if (!ready.ok) {
          throw new Error(
            ready.reason === 'sem-conta'
              ? 'Liga a conta em Os meus dados → Sincronização antes de pesquisar.'
              : 'Estás offline. A pesquisa nova espera pela ligação.',
          );
        }
        status.textContent = 'A procurar na internet… pode levar até um minuto.';
        try {
          const data = await remote.vidaSearch({
            fullName: nome,
            context: buildContext({
              birth: values.nascimento,
              city: values.cidade,
              job: values.profissao,
            }),
          });
          const search = searchFromServer(data.search);
          const findings = (data.findings || []).map((f) => findingFromServer(f, search.id));
          await guardar(search, findings);
          currentId = search.id;
          filtro = 'todos';
          status.textContent = '';
          results.refresh();
          toast(
            findings.length
              ? `${plural(findings.length, 'achado guardado', 'achados guardados')}. Marca cada um.`
              : 'Nenhum achado desta vez.',
          );
        } catch (error) {
          status.textContent = '';
          throw new Error(explain(error));
        }
      },
      { class: 'sheet', submit: 'Procurar na internet' },
      h(
        'div.columns',
        {},
        field('Nome completo', {
          name: 'nome',
          required: true,
          maxlength: 120,
          autocomplete: 'name',
          value: profile.fullName,
          hint: 'Como aparece nos documentos.',
        }),
        field('Data de nascimento', {
          name: 'nascimento',
          type: 'date',
          max: new Date().toISOString().slice(0, 10),
          hint: 'Ajuda a separar pessoas com o mesmo nome.',
        }),
      ),
      h(
        'div.columns',
        {},
        field('Cidade', { name: 'cidade', maxlength: 80 }),
        field('Profissão', { name: 'profissao', maxlength: 80 }),
      ),
      checkbox(
        'Confirmo que procuro informação pública sobre mim ou sobre alguém que autorizou esta pesquisa.',
        { name: 'consent', required: true },
      ),
    ),
    status,
    results,
    sourcesPanel(ctx),
    honesty(
      'A pesquisa é feita por dois serviços externos: Tavily (pesquisa) e Gemini (triagem). ' +
        'Só recebem o nome e o contexto que escreveres. Os achados ficam no teu livro e podem ser ' +
        'marcados à mão; nada aqui prova que uma informação é verdadeira — isso é a tua decisão. ' +
        'As miniaturas são carregadas dos sites originais.',
    ),
  );
}
