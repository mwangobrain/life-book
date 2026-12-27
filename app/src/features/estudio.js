/** Estúdio: quatro ferramentas que funcionam no próprio dispositivo, sem IA. */
import { h, live } from '../ui/dom.js';
import { pageHead, honesty } from '../ui/components.js';
import { field, form, button } from '../ui/forms.js';
import { confirmAction, toast } from '../ui/feedback.js';
import { fileToCanvas, canvasToBlob } from '../ui/images.js';
import { adjustPixels, cropBox } from '../core/image.js';
import { formatDate } from '../core/dates.js';
import { uid } from '../core/text.js';
import { saveFile } from '../services/platform.js';
import { ApiError, NetworkError } from '../services/api.js';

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

/** Os estilos da ilustração são frases fixas: quem escreve escolhe o tom, não o modelo. */
const ESTILOS_ILUSTRACAO = Object.freeze({
  ilustracao: 'Ilustração a lápis e aguarela',
  aguarela: 'Aguarela',
  fotografia: 'Fotografia antiga',
  tinta: 'Tinta preta',
});

const erroDaIlustracao = (error) => {
  if (error instanceof ApiError) {
    if (error.status === 401)
      return 'a sessão no servidor terminou — entra outra vez em Os meus dados';
    if (error.status === 429) return 'já pediste muitas imagens seguidas — espera uns minutos';
    if (error.status === 503) return 'o servidor não tem a chave da ilustração configurada';
    return error.message;
  }
  if (error instanceof NetworkError) return 'não consegui falar com o servidor';
  return (error && error.message) || 'não foi possível agora';
};

/**
 * Ilustrar uma memória (§20): o texto da memória é o prompt da imagem.
 * A imagem vem do servidor (Gemini), aparece aqui, e pode seguir como JPG
 * ou entrar numa memória que já está no livro.
 */
function illustrate(ctx) {
  const memorias = ctx.repo
    .all('memories')
    .slice()
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  const porId = new Map(memorias.map((m) => [m.id, m]));
  let imagem = null;
  let urlAtual = null;

  const campo = h('textarea', {
    id: 'illustrar-texto',
    name: 'texto',
    rows: 6,
    maxlength: 2000,
    required: true,
    placeholder: 'Escolhe uma memória em cima, ou escreve aqui a cena como a contarias.',
  });
  const escolha = h(
    'select',
    {
      id: 'illustrar-memoria',
      onchange: (evento) => {
        const memoria = porId.get(evento.target.value);
        if (memoria) campo.value = `${memoria.title}. ${memoria.narrative}`.slice(0, 2000);
      },
    },
    h('option', { value: '' }, '— escrever as palavras de outra memória —'),
    memorias.map((m) => h('option', { value: m.id }, m.title || 'Memória sem título')),
  );
  const estilo = h(
    'select',
    { id: 'illustrar-estilo' },
    Object.entries(ESTILOS_ILUSTRACAO).map(([id, nome]) => h('option', { value: id }, nome)),
  );
  const palco = h('div.scene', {}, h('p.hint', {}, 'A imagem aparece aqui depois de a gerares.'));
  const recado = h(
    'p.hint',
    {},
    'A imagem é feita no servidor, a partir do texto. Nada é guardado lá.',
  );
  const erro = h('p.form-error', { role: 'alert' });

  const descarregar = button(
    'Descarregar JPG',
    async () => {
      const jpeg = await canvasToBlob(await fileToCanvas(imagem, 1400), 'image/jpeg', 0.9);
      if (await saveFile('Ilustração.jpg', jpeg)) toast('Ilustração exportada.');
    },
    { kind: 'primary' },
  );
  const guardar = button('Pôr na memória', async () => {
    const memoria = porId.get(escolha.value);
    if (!imagem || !memoria) throw new Error('Escolhe primeiro a memória e gera a imagem.');
    const antigo = memoria.imageId || '';
    if (antigo) {
      const ok = await confirmAction(
        `“${memoria.title}” já tem uma imagem`,
        'A imagem atual sai do livro e esta entra no lugar dela.',
        'Substituir',
      );
      if (!ok) return;
    }
    const id = uid('img');
    await ctx.repo.commit({
      put: [['memories', { ...memoria, imageId: id }]],
      putBlobs: [{ id, blob: imagem }],
      removeBlobs: antigo ? [antigo] : [],
    });
    toast(`Imagem guardada em “${memoria.title}”.`);
  });
  descarregar.disabled = true;
  guardar.disabled = true;

  const mostrar = () => {
    if (urlAtual) URL.revokeObjectURL(urlAtual);
    urlAtual = imagem ? URL.createObjectURL(imagem) : null;
    const memoria = porId.get(escolha.value);
    palco.replaceChildren(
      h('img', { src: urlAtual, alt: `Ilustração${memoria ? ` de “${memoria.title}”` : ''}` }),
      memoria && h('p.hint', {}, `A partir de “${memoria.title}”.`),
    );
    descarregar.disabled = false;
    guardar.disabled = !escolha.value;
  };

  const gerar = button(
    'Gerar a imagem',
    async () => {
      const api = ctx.sync.api();
      const texto = campo.value.trim();
      const falta = !api
        ? 'Entra em Os meus dados: a imagem é feita no servidor.'
        : texto.length < 12
          ? 'Escreve a memória antes de pedir a imagem.'
          : '';
      if (falta) {
        erro.textContent = falta;
        throw new Error(falta);
      }
      gerar.disabled = true;
      const rotulo = gerar.textContent;
      gerar.textContent = 'A fazer a imagem…';
      recado.textContent = 'Pode levar até um minuto.';
      erro.textContent = '';
      try {
        const resposta = await api.illustrate({ texto, estilo: estilo.value });
        const bytes = Uint8Array.from(atob(resposta.image), (c) => c.charCodeAt(0));
        imagem = new Blob([bytes], { type: resposta.mimeType || 'image/png' });
        mostrar();
        recado.textContent = 'A imagem é feita no servidor, a partir do texto. Nada é guardado lá.';
      } catch (e) {
        erro.textContent = erroDaIlustracao(e);
      } finally {
        gerar.disabled = false;
        gerar.textContent = rotulo;
      }
    },
    { kind: 'primary' },
  );

  return h(
    'section.sheet.tool',
    {},
    h('h2', {}, 'Ilustrar uma memória'),
    h(
      'p',
      {},
      'A memória é o pedido da imagem: as palavras dela geram a cena. Escolhe uma memória do livro ou escreve as tuas.',
    ),
    h(
      'div.columns',
      {},
      h('div.field', {}, h('label', { for: 'illustrar-memoria' }, 'Memória do livro'), escolha),
      h('div.field', {}, h('label', { for: 'illustrar-estilo' }, 'Estilo'), estilo),
    ),
    h(
      'div.field',
      {},
      h('label', { for: 'illustrar-texto' }, 'O que a imagem deve mostrar'),
      campo,
      h(
        'p.hint',
        {},
        'Escolher uma memória traz o título e o texto dela para aqui; podes cortar o que não queres mostrar.',
      ),
    ),
    h('div.actions', {}, gerar),
    erro,
    palco,
    recado,
    h('div.actions', {}, descarregar, guardar),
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
    illustrate(ctx),
    clippings(ctx),
    honesty(
      'As fotografias e os recortes correm neste dispositivo. A ilustração é a única coisa que sai daqui: o texto da memória vai ao servidor, a imagem volta, e nenhum dos dois fica guardado.',
    ),
  );
}
