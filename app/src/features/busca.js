/** Busca, e leitura de uma memória. */
import { h, live, paragraphs } from '../ui/dom.js';
import { pageHead, empty, linkButton } from '../ui/components.js';
import { field, button } from '../ui/forms.js';
import { confirmAction, toast } from '../ui/feedback.js';
import { storedImage } from '../ui/images.js';
import { memoryCover, loadCoverPhotos } from '../ui/memory-cover.js';
import { STAGES, stageById, emotionById } from '../core/constants.js';
import { searchMemories, plural } from '../core/text.js';
import { quandoAconteceu, ordemDaMemoria } from '../core/memories.js';
import { formatDate } from '../core/dates.js';
import { navigate, hashFor } from '../core/router.js';

/**
 * O trecho que casou com o que se procurou, com a palavra marcada. Sem acerto no texto
 * da memória (o título ou uma pessoa, por exemplo), mostra o início da narrativa.
 */
function trechoDoAcerto(memoria, query) {
  const narrativa = String(memoria.narrative || '');
  const procurado = String(query || '').trim();
  const janela = 110;
  if (!procurado) {
    return [narrativa.slice(0, janela) + (narrativa.length > janela ? '…' : '')];
  }
  const i = narrativa.toLowerCase().indexOf(procurado.toLowerCase());
  if (i < 0) {
    return [narrativa.slice(0, janela) + (narrativa.length > janela ? '…' : '')];
  }
  const inicio = Math.max(0, i - 35);
  const fim = Math.min(narrativa.length, i + procurado.length + 60);
  return [
    (inicio > 0 ? '…' : '') + narrativa.slice(inicio, i),
    h('mark', {}, narrativa.slice(i, i + procurado.length)),
    narrativa.slice(i + procurado.length, fim) + (fim < narrativa.length ? '…' : ''),
  ];
}

/** Memória aberta, com edição e eliminação. */
function memoryPage(ctx, id) {
  return live(ctx, () => {
    const memory = ctx.repo.get('memories', id);
    if (!memory) {
      return [
        pageHead('Memória não encontrada', 'Pode ter sido apagada neste ou noutro dispositivo.'),
        linkButton('Procurar outra', 'busca'),
      ];
    }
    const facts = [
      ['Etapa', stageById(memory.stage).name],
      ['Pessoas', memory.people],
      ['Lugar', memory.place],
      ['Bens', memory.bens],
      ['Emoções', memory.emotions.map((e) => emotionById(e).name).join(', ')],
      ['Quando aconteceu', quandoAconteceu(memory)],
      ['Escrita a', formatDate(memory.date)],
    ].filter(([, v]) => v);
    return h(
      'article.reading',
      {},
      h('p', {}, h('a', { href: hashFor('busca') }, 'Voltar à busca')),
      pageHead(memory.title, memory.question),
      h('div.prose', {}, paragraphs(memory.narrative)),
      storedImage(ctx, memory.imageId, `Fotografia de “${memory.title}”`),
      h(
        'dl.facts-list',
        {},
        facts.map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v))),
      ),
      h(
        'div.actions',
        {},
        linkButton('Editar', 'pergunta', { editar: memory.id }),
        button(
          'Apagar',
          async () => {
            const text = 'Sai do livro, da linha do tempo e do mapa. Não há como desfazer.';
            if (!(await confirmAction(`Apagar “${memory.title}”?`, text, 'Apagar memória'))) return;
            await ctx.repo.commit({
              remove: [['memories', memory.id]],
              removeBlobs: [memory.imageId],
            });
            toast('Memória apagada.');
            navigate('linha-do-tempo');
          },
          { kind: 'danger' },
        ),
      ),
    );
  });
}

export function render(ctx, params) {
  if (params.get('memoria')) return memoryPage(ctx, params.get('memoria'));
  let query = params.get('q') || '';
  const area = h('div.busca-resultados');
  /** Endereços das fotografias das capas, libertados a cada pintura e ao sair. */
  let urls = [];

  const esquecerImagens = () => {
    urls.forEach((url) => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        /* já libertado */
      }
    });
    urls = [];
  };

  /** Uma prateleira por etapa, com o trecho que casou debaixo de cada capa. */
  function prateleira(etapa, memorias) {
    return h(
      'section.prateleira-vida',
      { 'data-etapa': etapa.id },
      h(
        'h2',
        {},
        h('span', {}, etapa.name),
        h('span.prateleira-vida__anos', {}, plural(memorias.length, 'memória', 'memórias')),
      ),
      h(
        'div.estante.estante--memorias.estante--resultados',
        {},
        h(
          'ul.estante__prateleira',
          {},
          memorias.map((memoria) =>
            h(
              'li.estante-livro.estante-memoria.estante-memoria--resultado',
              {},
              memoryCover(memoria, { etapa, repo: ctx.repo }),
              h('span.estante-livro__tabua', { 'aria-hidden': 'true' }),
              h('p.resultado-trecho', {}, trechoDoAcerto(memoria, query)),
            ),
          ),
        ),
      ),
    );
  }

  const pintar = () => {
    esquecerImagens();
    const todas = ctx.repo.all('memories');
    if (!todas.length) {
      area.replaceChildren(
        ...[empty('Ainda não há memórias para procurar.', linkButton('Contar uma', 'pergunta'))]
          .flat(Infinity)
          .filter(Boolean),
      );
      return;
    }
    const encontradas = query.trim()
      ? searchMemories(todas, query).sort((a, b) =>
          ordemDaMemoria(b).localeCompare(ordemDaMemoria(a)),
        )
      : todas.slice().sort((a, b) => ordemDaMemoria(b).localeCompare(ordemDaMemoria(a)));
    const porEtapa = STAGES.map((etapa) => [
      etapa,
      encontradas.filter((m) => m.stage === etapa.id),
    ]).filter(([, lista]) => lista.length);
    area.replaceChildren(
      ...[
        h(
          'p.meta',
          { role: 'status' },
          query.trim()
            ? plural(encontradas.length, 'memória encontrada', 'memórias encontradas')
            : `Todas as memórias (${encontradas.length})`,
        ),
        porEtapa.map(([etapa, lista]) => prateleira(etapa, lista)),
        !encontradas.length &&
          h('p', {}, 'Experimenta uma palavra só, ou o nome de uma pessoa ou lugar.'),
      ]
        .flat(Infinity)
        .filter(Boolean),
    );
    loadCoverPhotos(ctx, area, urls);
  };

  pintar();
  ctx.onLeave(esquecerImagens);
  ctx.onLeave(ctx.repo.subscribe(pintar));

  return h(
    'div',
    {},
    pageHead('Busca', 'Procura por título, texto, pessoa, lugar, bem, etapa ou emoção.'),
    h(
      'search',
      {},
      field('O que procuras', {
        type: 'search',
        required: true,
        value: query,
        oninput: (e) => {
          query = e.target.value;
          pintar();
        },
      }),
    ),
    area,
  );
}
