/** Estúdio: quatro ferramentas que funcionam no próprio dispositivo, sem IA. */
import { h, svg, live } from '../ui/dom.js';
import { pageHead, honesty } from '../ui/components.js';
import { field, form, button } from '../ui/forms.js';
import { confirmAction, toast } from '../ui/feedback.js';
import { fileToCanvas, canvasToBlob } from '../ui/images.js';
import { adjustPixels, cropBox } from '../core/image.js';
import { composeScene } from '../core/illustration.js';
import { MOOD_PALETTES } from '../core/constants.js';
import { formatDate } from '../core/dates.js';
import { uid } from '../core/text.js';
import { saveFile } from '../services/platform.js';

const slider = (label, props) => field(label, { type: 'range', required: true, ...props });

/** Base das duas ferramentas de fotografia: original ao lado do resultado. */
function photoTool({ title, text, sliders, draw, fileName }) {
  let source = null;
  let frame = 0;
  const before = h('div.canvas-slot', {}, h('p.hint', {}, 'A tua fotografia aparece aqui.'));
  const result = h('canvas', { width: 1, height: 1, role: 'img', 'aria-label': 'Resultado' });
  const compare = h(
    'div.compare',
    {},
    h('figure', {}, before, h('figcaption', {}, 'Antes')),
    h('figure', {}, h('div.canvas-slot', {}, result), h('figcaption', {}, 'Depois')),
  );
  const controls = h('div.columns');
  const values = () =>
    Object.fromEntries(
      [...controls.querySelectorAll('input')].map((i) => [i.name, Number(i.value)]),
    );
  const paint = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => source && draw(source, result, values()));
  };
  controls.append(...sliders.map(([label, props]) => slider(label, { ...props, oninput: paint })));
  const save = button(
    'Exportar PNG',
    async () => {
      if (await saveFile(fileName, await canvasToBlob(result))) toast('Imagem exportada.');
    },
    { kind: 'primary', disabled: true },
  );
  const upload = field('Fotografia', {
    type: 'file',
    accept: 'image/*',
    required: true,
    onchange: async (e) => {
      if (!e.target.files[0]) return;
      try {
        source = await fileToCanvas(e.target.files[0]);
        source.setAttribute('role', 'img');
        source.setAttribute('aria-label', 'Original');
        before.replaceChildren(source);
        save.disabled = false;
        paint();
      } catch (error) {
        toast(error.message, 'error');
      }
    },
  });
  return h(
    'section.sheet.tool',
    {},
    h('h2', {}, title),
    h('p', {}, text),
    upload,
    compare,
    controls,
    h(
      'div.actions',
      {},
      save,
      button('Repor', () => {
        controls.querySelectorAll('input').forEach((i) => {
          i.value = i.defaultValue;
        });
        paint();
      }),
    ),
  );
}

const enhance = () =>
  photoTool({
    title: 'Melhorar uma fotografia',
    text: 'Dá vida a fotografias escuras ou desbotadas.',
    fileName: 'Fotografia melhorada.png',
    sliders: [
      ['Brilho', { name: 'brightness', min: 40, max: 180 }],
      ['Contraste', { name: 'contrast', min: 40, max: 180 }],
      ['Saturação', { name: 'saturation', min: 0, max: 200 }],
    ].map(([l, p]) => [l, { ...p, value: 100 }]),
    draw(source, target, values) {
      target.width = source.width;
      target.height = source.height;
      const data = source.getContext('2d').getImageData(0, 0, source.width, source.height);
      adjustPixels(data.data, values);
      target.getContext('2d').putImageData(data, 0, 0);
    },
  });

const restore = () =>
  photoTool({
    title: 'Recortar e redimensionar',
    text: 'Retira margens gastas e ajusta o tamanho. Rasgões e manchas não são reparados.',
    fileName: 'Fotografia recortada.png',
    sliders: [
      ...['top', 'right', 'bottom', 'left'].map((name, i) => [
        `Cortar ${['em cima', 'à direita', 'em baixo', 'à esquerda'][i]} (%)`,
        { name, min: 0, max: 45, value: 0 },
      ]),
      ['Tamanho final (%)', { name: 'scale', min: 10, max: 200, value: 100 }],
    ],
    draw(source, target, values) {
      const box = cropBox(source.width, source.height, values);
      target.width = box.outW;
      target.height = box.outH;
      const c = target.getContext('2d');
      c.imageSmoothingQuality = 'high';
      c.drawImage(source, box.x, box.y, box.w, box.h, 0, 0, box.outW, box.outH);
    },
  });

/** Desenha a cena como SVG autónomo, com as cores nos atributos para o ficheiro exportado. */
function sceneSvg(scene, label) {
  const { width, height, palette, hills, sun, birds } = scene;
  const stops = (id, colors) =>
    svg(
      'linearGradient',
      { id, x1: 0, y1: 0, x2: 0, y2: 1 },
      svg('stop', { offset: '0%', 'stop-color': colors[0] }),
      svg('stop', { offset: '100%', 'stop-color': colors[1] }),
    );
  return svg(
    'svg',
    { viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': label },
    svg('defs', {}, stops('sky', palette.sky), stops('land', palette.land)),
    svg('rect', { width, height, fill: 'url(#sky)' }),
    svg('circle', { cx: sun.x, cy: sun.y, r: sun.r, fill: palette.sun }),
    birds.map((b) =>
      svg('path', {
        d: `M ${b.x - b.s} ${b.y} q ${b.s / 2} ${-b.s / 1.6} ${b.s} 0 q ${b.s / 2} ${-b.s / 1.6} ${b.s} 0`,
        fill: 'none',
        stroke: palette.land[1],
        'stroke-width': 2,
        'stroke-linecap': 'round',
      }),
    ),
    hills.map((d, i) => svg('path', { d, fill: 'url(#land)', opacity: 0.4 + i * 0.2 })),
  );
}

function illustrate() {
  const stage = h('div.scene');
  let text = '';
  let mood = 'alegria';
  const paint = () =>
    stage.replaceChildren(
      sceneSvg(
        composeScene(text, mood),
        `Paisagem ilustrada, ${MOOD_PALETTES[mood].name.toLowerCase()}`,
      ),
    );
  paint();
  return h(
    'section.sheet.tool',
    {},
    h('h2', {}, 'Ilustrar uma memória'),
    h('p', {}, 'As tuas palavras geram uma paisagem única. As mesmas palavras dão sempre a mesma.'),
    h(
      'div.columns',
      {},
      field('Palavras da memória', {
        required: true,
        maxlength: 300,
        oninput: (e) => {
          text = e.target.value;
          paint();
        },
      }),
      field('Tom', {
        as: 'select',
        required: true,
        options: Object.entries(MOOD_PALETTES).map(([id, p]) => [id, p.name]),
        onchange: (e) => {
          mood = e.target.value;
          paint();
        },
      }),
    ),
    stage,
    h(
      'div.actions',
      {},
      button(
        'Exportar SVG',
        async () => {
          const source = new XMLSerializer().serializeToString(stage.firstElementChild);
          if (await saveFile('Ilustração.svg', source, 'image/svg+xml'))
            toast('Ilustração exportada.');
        },
        { kind: 'primary' },
      ),
    ),
  );
}

function clippings(ctx) {
  return h(
    'section.sheet.tool',
    {},
    h('h2', {}, 'Guardar um recorte'),
    h(
      'p',
      {},
      'Passa a texto uma carta ou um recorte de jornal, com o telemóvel ou à mão, e guarda-o aqui.',
    ),
    form(
      async (values, node) => {
        if (!values.text.trim()) throw new Error('Escreve ou cola o texto.');
        const now = new Date().toISOString();
        await ctx.repo.commit({
          put: [
            [
              'notes',
              { id: uid('n'), title: values.title.trim(), text: values.text, createdAt: now },
            ],
          ],
        });
        node.reset();
        toast('Recorte guardado.');
      },
      { submit: 'Guardar recorte' },
      field('Título', { name: 'title', maxlength: 160 }),
      field('Texto', { name: 'text', as: 'textarea', rows: 5, required: true, maxlength: 200000 }),
    ),
    live(ctx, () => {
      const notes = ctx.repo.all('notes').sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return h(
        'ul.records',
        {},
        notes.map((n) =>
          h(
            'li',
            {},
            h('h3', {}, n.title || 'Recorte sem título'),
            h('p.prewrap', {}, n.text),
            h('p.meta', {}, formatDate(n.createdAt)),
            button(
              'Apagar',
              async () => {
                if (
                  await confirmAction('Apagar este recorte?', 'Não há como desfazer.', 'Apagar')
                ) {
                  await ctx.repo.commit({ remove: [['notes', n.id]] });
                }
              },
              { kind: 'small', 'aria-label': `Apagar ${n.title || 'recorte'}` },
            ),
          ),
        ),
      );
    }),
  );
}

export function render(ctx) {
  return h(
    'div',
    {},
    pageHead('Estúdio', 'Trata fotografias, cria ilustrações e guarda recortes, sem saíres daqui.'),
    enhance(),
    restore(),
    illustrate(),
    clippings(ctx),
    honesty(
      'Tudo corre neste dispositivo e não usa inteligência artificial. Não repara rasgões nem lê texto de imagens.',
    ),
  );
}
