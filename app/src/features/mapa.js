/** Mapa Emocional: gráfico por etapa, frequências e biografia emocional. */
import { h, svg, live } from '../ui/dom.js';
import { pageHead, bars, empty, honesty, linkButton } from '../ui/components.js';
import { stageScores, emotionCounts, emotionalBiography } from '../core/memories.js';
import { lerMapa } from '../core/leitura.js';
import { layoutChart } from '../core/chart.js';
import { ageAt, stageForAge } from '../core/dates.js';
import { plural } from '../core/text.js';

const BOX = { width: 760, height: 340, left: 110, right: 60, top: 36, bottom: 64 };

const describe = (score) => {
  if (score === null) return 'sem emoções marcadas';
  if (score > 0.5) return 'luminoso';
  if (score > 0.1) return 'mais leve do que pesado';
  if (score >= -0.1) return 'equilibrado';
  if (score >= -0.5) return 'mais pesado do que leve';
  return 'difícil';
};

/** Gráfico SVG. A etapa atual pulsa (a animação está no CSS e respeita as preferências). */
function moodChart(scores, currentId) {
  const { slots, line, area, yFor } = layoutChart(scores, BOX);
  const summary = scores.map((s) => `${s.name}: ${describe(s.score)}`).join('; ');
  return h(
    'div.chart',
    { tabindex: '0', role: 'group', 'aria-label': 'Gráfico do tom emocional' },
    svg(
      'svg',
      { viewBox: `0 0 ${BOX.width} ${BOX.height}`, role: 'img', 'aria-label': `${summary}.` },
      svg(
        'defs',
        {},
        svg(
          'linearGradient',
          { id: 'area-grad', x1: 0, y1: 0, x2: 0, y2: 1 },
          svg('stop', { offset: '0%', class: 'grad-from' }),
          svg('stop', { offset: '100%', class: 'grad-to' }),
        ),
      ),
      [
        [1, 'Luminoso'],
        [0, 'Equilibrado'],
        [-1, 'Difícil'],
      ].map(([value, label]) => [
        svg('line', {
          class: 'grid',
          x1: BOX.left - 14,
          x2: BOX.width - BOX.right + 14,
          y1: yFor(value),
          y2: yFor(value),
        }),
        svg(
          'text',
          { class: 'tick', x: BOX.left - 24, y: yFor(value) + 4, 'text-anchor': 'end' },
          label,
        ),
      ]),
      area && svg('path', { d: area, fill: 'url(#area-grad)' }),
      line && svg('path', { d: line, class: 'curve' }),
      slots.map((s) => [
        s.y !== null &&
          s.id === currentId &&
          svg('circle', { class: 'glow', cx: s.x, cy: s.y, r: 14 }),
        s.y !== null &&
          svg('circle', { class: s.id === currentId ? 'dot now' : 'dot', cx: s.x, cy: s.y, r: 7 }),
        svg(
          'text',
          { class: 'stage', x: s.x, y: BOX.height - 34, 'text-anchor': 'middle' },
          s.name,
        ),
        svg(
          'text',
          { class: 'tick', x: s.x, y: BOX.height - 14, 'text-anchor': 'middle' },
          plural(s.count, 'memória', 'memórias'),
        ),
      ]),
    ),
  );
}

export function render(ctx) {
  return h(
    'div',
    {},
    pageHead('Mapa emocional', 'O que sentiste em cada etapa, a partir das emoções que marcaste.'),
    live(ctx, () => {
      const memories = ctx.repo.all('memories');
      if (!memories.length) {
        return empty(
          'O mapa desenha-se à medida que contares memórias e marcares o que sentiste.',
          linkButton('Contar uma memória', 'pergunta'),
        );
      }
      const counts = emotionCounts(memories);
      const scores = stageScores(memories);
      const current = stageForAge(ageAt(ctx.repo.profile().birthDate));
      const leitura = lerMapa(memories, { birthDate: ctx.repo.profile().birthDate });
      const semEmocoes = !counts.length;
      return [
        semEmocoes
          ? h(
              'p.warning',
              {},
              'O gráfico desenha-se com as emoções que marcas em cada memória. Ainda não marcaste nenhuma — a leitura abaixo mostra o resto.',
            )
          : moodChart(scores, current.id),
        leituraSection(leitura),
        !semEmocoes &&
          h(
            'section.bio',
            {},
            h('h2', {}, 'Biografia emocional'),
            emotionalBiography(memories).map((t) => h('p', {}, t)),
          ),
        !semEmocoes &&
          h(
            'div.columns',
            {},
            h(
              'section',
              {},
              h('h2', {}, 'As três mais presentes'),
              h(
                'ol.top',
                {},
                counts
                  .slice(0, 3)
                  .map((e) =>
                    h(
                      'li',
                      {},
                      h('b', {}, e.name),
                      ` em ${plural(e.count, 'memória', 'memórias')}`,
                    ),
                  ),
              ),
              h('h2', {}, 'Memórias por etapa'),
              bars(scores),
            ),
            h('section', {}, h('h2', {}, 'Todas as emoções'), bars(counts)),
          ),
      ];
    }),
  );
}

/** A leitura em palavras: padrões, silêncios e perguntas por onde continuar. */
function leituraSection({ observacoes, convites }) {
  return h(
    'section.leitura',
    {},
    h('h2', {}, 'O que o mapa mostra'),
    honesty(
      'Isto são padrões das memórias que escreveste — não é um diagnóstico nem substitui quem te acompanha.',
    ),
    h(
      'ul.leitura-lista',
      {},
      observacoes.map((o) => h('li', { 'data-leitura': o.id }, o.texto)),
    ),
    convites.length > 0 &&
      h(
        'div.leitura-convites',
        {},
        h('h3', {}, 'Por onde continuar'),
        h(
          'ul',
          {},
          convites.map((c) =>
            h(
              'li',
              {},
              h('p', {}, c.texto),
              linkButton('Contar esta', 'pergunta', { etapa: c.etapa }, 'quiet'),
            ),
          ),
        ),
      ),
  );
}
