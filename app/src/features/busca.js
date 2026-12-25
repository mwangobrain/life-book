/** Busca, e leitura de uma memória. */
import { h, live, paragraphs } from '../ui/dom.js';
import { pageHead, memoryItem, empty, linkButton } from '../ui/components.js';
import { field, button } from '../ui/forms.js';
import { confirmAction, toast } from '../ui/feedback.js';
import { storedImage } from '../ui/images.js';
import { stageById, emotionById } from '../core/constants.js';
import { searchMemories, plural } from '../core/text.js';
import { quandoAconteceu, ordemDaMemoria } from '../core/memories.js';
import { formatDate } from '../core/dates.js';
import { navigate, hashFor } from '../core/router.js';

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
  const results = live(ctx, () => {
    const all = ctx.repo.all('memories');
    const found = query.trim()
      ? searchMemories(all, query).sort((a, b) =>
          ordemDaMemoria(b).localeCompare(ordemDaMemoria(a)),
        )
      : all.slice().sort((a, b) => ordemDaMemoria(b).localeCompare(ordemDaMemoria(a)));
    if (!all.length) {
      return empty('Ainda não há memórias para procurar.', linkButton('Contar uma', 'pergunta'));
    }
    return [
      h(
        'p.meta',
        { role: 'status' },
        query.trim()
          ? plural(found.length, 'memória encontrada', 'memórias encontradas')
          : `Todas as memórias (${found.length})`,
      ),
      found.length > 0 &&
        h(
          'ul.memories',
          {},
          found.map((m) => memoryItem(m, { level: 'h2' })),
        ),
      !found.length && h('p', {}, 'Experimenta uma palavra só, ou o nome de uma pessoa ou lugar.'),
    ];
  });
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
          results.refresh();
        },
      }),
    ),
    results,
  );
}
