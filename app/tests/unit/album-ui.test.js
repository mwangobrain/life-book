// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../src/ui/feedback.js', () => ({
  toast: vi.fn(),
  confirmAction: vi.fn(async () => true),
  dialog: vi.fn(async () => null),
}));

// O canvas não existe no jsdom: a redução da fotografia é substituída por um data URL fixo.
vi.mock('../../src/ui/images.js', async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, blobToDataUrl: vi.fn(async () => 'data:image/jpeg;base64,Zm90bw==') };
});

import { render } from '../../src/features/biblioteca.js';
import { dialog, toast } from '../../src/ui/feedback.js';
import { blobToDataUrl } from '../../src/ui/images.js';

const CATEGORIAS = [
  {
    id: 'album-ilustrado',
    nome: 'Álbum ilustrado',
    descricao: 'Narrativa curta em pranchas, cada uma com uma fotografia do acervo.',
    publico: 'Crianças da família e quem folheia',
    estrutura: [
      { titulo: 'Abertura', proposito: 'Uma prancha que apresenta o álbum.' },
      { titulo: 'Pranchas', proposito: 'Uma prancha por fotografia.' },
    ],
    fontes: [
      { id: 'memorias', nome: 'Memórias' },
      { id: 'bens', nome: 'Bens' },
    ],
    privado: false,
    ficcao: false,
  },
  {
    id: 'memorias-netos',
    nome: 'Memórias para os netos',
    descricao: 'A vida contada a crianças.',
    publico: 'Netos e bisnetos',
    estrutura: [{ titulo: 'A casa onde cresci', proposito: 'O lugar da infância.' }],
    fontes: [{ id: 'memorias', nome: 'Memórias' }],
    privado: false,
    ficcao: false,
  },
];

const livro = (over = {}) => ({
  id: 'bkv_album',
  categoria: 'album-ilustrado',
  categoriaNome: 'Álbum ilustrado',
  titulo: 'O nosso álbum',
  publico: 'Crianças da família',
  paginas: 40,
  fontes: ['memorias'],
  etapas: [],
  estado: 'rascunho',
  privado: false,
  ficcao: false,
  criadoEm: '2026-12-24T22:00:00.000Z',
  atualizadoEm: '2026-12-24T22:00:00.000Z',
  aprovadoEm: '',
  capitulos: { total: 2, escritos: 0, palavras: 0 },
  ...over,
});

const capitulo = (numero, over = {}) => ({
  numero,
  titulo: numero === 1 ? 'A casa do quintal' : 'A escola da missão',
  resumo: '',
  texto: '',
  palavras: 0,
  estado: 'vazio',
  ficcao: false,
  temTexto: false,
  atualizadoEm: '2026-12-24T22:00:00.000Z',
  ...over,
});

const CAPITULOS = [
  capitulo(1, { texto: 'Um quintal comprido.', estado: 'gerado', temTexto: true, palavras: 3 }),
  capitulo(2),
];

const MEMORIAS = [
  {
    id: 'm1',
    title: 'O poço do quintal',
    stage: 'infantil',
    date: '1954-06-01T00:00:00.000Z',
    narrative: 'A minha mãe proibiu-nos de chegar ao poço.',
    people: '',
    place: 'Chaves',
    emotions: [],
    imageId: 'img1',
  },
  {
    id: 'm2',
    title: 'O primeiro artigo',
    stage: 'adulto',
    date: '1990-01-01T00:00:00.000Z',
    narrative: 'Publiquei sobre as ruas da cidade.',
    people: '',
    place: '',
    emotions: [],
    imageId: 'img2',
  },
  {
    id: 'm3',
    title: 'Sem fotografia',
    stage: 'adulto',
    date: '',
    narrative: 'Uma memória sem imagem.',
    people: '',
    place: 'Luanda',
    emotions: [],
  },
];

const FOTO = (imagem = 'img1', over = {}) => ({
  imageId: imagem,
  memoriaId: imagem === 'img1' ? 'm1' : 'm2',
  titulo: imagem === 'img1' ? 'O poço do quintal' : 'O primeiro artigo',
  legenda: imagem === 'img1' ? '1 de junho de 1954 — Chaves' : '1 de janeiro de 1990',
  personalizada: false,
  capitulo: null,
  ...over,
});

function contexto({ api, device = {}, blobs = {} } = {}) {
  const guardado = { memories: MEMORIAS };
  const disco = { ...device };
  const repo = {
    all: (nome) => [...(guardado[nome] || [])],
    profile: () => ({ id: 'p1', fullName: 'Ana Silva' }),
    device: vi.fn(async (chave) => (chave in disco ? disco[chave] : null)),
    setDevice: vi.fn(async (chave, valor) => {
      disco[chave] = valor;
    }),
    blob: vi.fn(async (id) => blobs[id] || null),
  };
  return {
    repo,
    disco,
    sync: { api: () => api },
    profileId: 'p1',
    onLeave: () => {},
  };
}

function apiFalsa(over = {}) {
  return {
    booksCategories: vi.fn(async () => CATEGORIAS),
    books: vi.fn(async () => [livro()]),
    bookOne: vi.fn(async () => ({ book: livro(), chapters: CAPITULOS })),
    createBook: vi.fn(async (body) => ({
      book: livro({ id: 'bkv_novo', titulo: body.titulo, categoria: body.categoria }),
    })),
    booksOutline: vi.fn(async () => ({
      book: livro({ id: 'bkv_novo' }),
      chapters: CAPITULOS,
    })),
    booksGenerateChapter: vi.fn(async (id, numero) => ({
      book: livro({ estado: 'em_edicao' }),
      chapter: {
        ...capitulo(numero),
        texto: 'Escrito.',
        palavras: 1,
        estado: 'gerado',
        temTexto: true,
      },
    })),
    updateBookChapter: vi.fn(async (id, numero, body) => ({
      book: livro({ estado: 'em_edicao' }),
      chapter: { ...capitulo(numero), ...body },
    })),
    updateBook: vi.fn(async (id, body) => ({ book: livro({ estado: body.estado }) })),
    deleteBook: vi.fn(async () => null),
    ...over,
  };
}

const esperar = async (n = 8) => {
  for (let i = 0; i < n; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

const botao = (raiz, texto) =>
  [...raiz.querySelectorAll('button')].find((b) => b.textContent.trim() === texto);

const cartao = (raiz, nome) =>
  [...raiz.querySelectorAll('li.categoria')].find((li) => li.textContent.includes(nome));

async function montar(ctx) {
  document.body.replaceChildren();
  const node = render(ctx);
  document.body.append(node);
  await esperar();
  return node;
}

beforeEach(() => {
  vi.mocked(toast).mockClear();
  vi.mocked(blobToDataUrl).mockClear();
  URL.createObjectURL = vi.fn(() => 'blob:foto');
  URL.revokeObjectURL = vi.fn();
});

describe('Álbum ilustrado: assistente', () => {
  it('mostra as fotografias do acervo no passo novo', async () => {
    const api = apiFalsa();
    const ctx = contexto({ api, blobs: { img1: new Blob(['a']), img2: new Blob(['b']) } });
    const node = await montar(ctx);
    cartao(node, 'Álbum ilustrado').querySelector('.capa__info .btn').click();
    await esperar();

    const formulario = node.querySelector('form');
    const fotos = formulario.querySelectorAll('[name="fotos"]');
    expect(fotos).toHaveLength(2);
    expect(formulario.textContent).toContain('O poço do quintal');
    expect(formulario.textContent).toContain('1 de junho de 1954 — Chaves');
    // A memória sem fotografia não aparece para escolher.
    expect(
      [...formulario.querySelectorAll('.foto-texto strong')].map((s) => s.textContent),
    ).toEqual(['O poço do quintal', 'O primeiro artigo']);
  });

  it('sem fotografias escolhidas o livro cria-se na mesma', async () => {
    const api = apiFalsa();
    const ctx = contexto({ api });
    const node = await montar(ctx);
    cartao(node, 'Álbum ilustrado').querySelector('.capa__info .btn').click();
    await esperar();

    node.querySelector('form').dispatchEvent(new Event('submit'));
    await esperar();

    expect(api.createBook).toHaveBeenCalledWith(
      expect.objectContaining({ categoria: 'album-ilustrado' }),
    );
    expect(ctx.repo.setDevice).toHaveBeenCalledWith('album:p1:bkv_novo', { fotos: [] });
    expect(node.textContent).toContain('Este álbum ainda não tem fotografias.');
  });

  it('as outras categorias não ganham o passo das fotografias', async () => {
    const api = apiFalsa();
    const node = await montar(contexto({ api }));
    cartao(node, 'Memórias para os netos').querySelector('.capa__info .btn').click();
    await esperar();
    expect(node.querySelector('[name="fotos"]')).toBeNull();
    expect(node.textContent).not.toContain('Fotografias do acervo');
  });

  it('guarda as fotografias escolhidas e mostra o painel no livro', async () => {
    const api = apiFalsa();
    const ctx = contexto({ api, blobs: { img1: new Blob(['a']), img2: new Blob(['b']) } });
    const node = await montar(ctx);
    cartao(node, 'Álbum ilustrado').querySelector('.capa__info .btn').click();
    await esperar();

    const formulario = node.querySelector('form');
    formulario.querySelector('[name="fotos"][value="img1"]').checked = true;
    formulario.dispatchEvent(new Event('submit'));
    await esperar();

    const guardado = ctx.repo.setDevice.mock.calls.at(-1)[1];
    expect(guardado.fotos.map((f) => f.imageId)).toEqual(['img1']);
    expect(guardado.fotos[0]).toMatchObject({
      memoriaId: 'm1',
      titulo: 'O poço do quintal',
      capitulo: null,
    });
    expect(node.textContent).toContain('Fotografias do álbum');
    expect(node.textContent).toContain('O poço do quintal');
  });
});

describe('Álbum ilustrado: livro sem fotografias', () => {
  it('deixa juntar fotografias do acervo depois de o livro existir', async () => {
    const api = apiFalsa();
    const ctx = contexto({ api, blobs: { img1: new Blob(['a']), img2: new Blob(['b']) } });
    const node = await montar(ctx);
    botao(node, 'Abrir').click();
    await esperar();
    expect(node.textContent).toContain('Este álbum ainda não tem fotografias.');

    vi.mocked(dialog).mockResolvedValueOnce(['img2']);
    botao(node, 'Escolher fotografias do acervo').click();
    await esperar();

    const guardado = ctx.repo.setDevice.mock.calls.at(-1)[1];
    expect(guardado.fotos.map((f) => f.imageId)).toEqual(['img2']);
    expect(node.textContent).toContain('O primeiro artigo');
  });
});

describe('Álbum ilustrado: atribuição a capítulos', () => {
  const comFoto = (over = {}) => ({ 'album:p1:bkv_album': { fotos: [FOTO('img1', over)] } });

  it('associa a fotografia ao capítulo escolhido no menu', async () => {
    const api = apiFalsa();
    const ctx = contexto({
      api,
      device: comFoto(),
      blobs: { img1: new Blob(['a']) },
    });
    const node = await montar(ctx);
    botao(node, 'Abrir').click();
    await esperar();

    const select = node.querySelector('.foto-linha select');
    expect(select.value).toBe('');
    select.value = '2';
    select.dispatchEvent(new Event('change'));
    await esperar();

    const guardado = ctx.repo.setDevice.mock.calls.at(-1)[1];
    expect(guardado.fotos[0].capitulo).toBe(2);
    expect(node.textContent).toContain('Cap. 2: 1/3');
  });

  it('recusa a quarta fotografia no mesmo capítulo com um aviso', async () => {
    const api = apiFalsa();
    const ctx = contexto({
      api,
      device: {
        'album:p1:bkv_album': {
          fotos: [
            FOTO('img1', { capitulo: 1 }),
            FOTO('img2', { capitulo: 1 }),
            { ...FOTO('img2'), imageId: 'img3', memoriaId: 'm3', capitulo: 1 },
            { ...FOTO('img2'), imageId: 'img4', memoriaId: 'm4' },
          ],
        },
      },
      blobs: { img1: new Blob(['a']), img2: new Blob(['b']), img3: new Blob(['c']) },
    });
    const node = await montar(ctx);
    botao(node, 'Abrir').click();
    await esperar();

    expect(node.textContent).toContain('Cap. 1: 3/3');

    // A última fotografia está sem capítulo: tentar pô-la no capítulo cheio é recusado.
    const select = [...node.querySelectorAll('.foto-linha select')].at(-1);
    select.value = '1';
    select.dispatchEvent(new Event('change'));
    await esperar();

    expect(toast).toHaveBeenCalledWith(expect.stringContaining('3 fotografias'), 'error');
  });
});

describe('Álbum ilustrado: editor do capítulo', () => {
  const comFoto = (over = {}) => ({ 'album:p1:bkv_album': { fotos: [FOTO('img1', over)] } });

  it('mostra a narrativa e as fotografias com a legenda editável', async () => {
    const api = apiFalsa();
    const ctx = contexto({
      api,
      device: comFoto({ capitulo: 1 }),
      blobs: { img1: new Blob(['a']) },
    });
    const node = await montar(ctx);
    botao(node, 'Abrir').click();
    await esperar();
    botao(node, 'Abrir').click();
    await esperar();

    expect(node.querySelector('textarea').value).toBe('Um quintal comprido.');
    const pranchas = node.querySelector('.pranchas');
    expect(pranchas).toBeTruthy();
    const legenda = pranchas.querySelector('input');
    expect(legenda.value).toBe('1 de junho de 1954 — Chaves');

    legenda.value = 'O poço da avó, em Chaves';
    legenda.dispatchEvent(new Event('change'));
    await esperar();

    const guardado = ctx.repo.setDevice.mock.calls.at(-1)[1];
    expect(guardado.fotos[0]).toMatchObject({
      legenda: 'O poço da avó, em Chaves',
      personalizada: true,
      capitulo: 1,
    });
    expect(toast).toHaveBeenCalledWith('Legenda guardada.');
  });

  it('um capítulo sem imagem mostra a narrativa e diz que não tem fotografias', async () => {
    const api = apiFalsa();
    const ctx = contexto({
      api,
      device: comFoto({ capitulo: 1 }),
      blobs: { img1: new Blob(['a']) },
    });
    const node = await montar(ctx);
    botao(node, 'Abrir').click();
    await esperar();
    botao(node, 'Escrever').click();
    await esperar();

    expect(node.textContent).toContain('Este capítulo não tem fotografias');
    expect(node.querySelector('.pranchas')).toBeNull();
  });

  it('avisa quando a fotografia foi apagada do acervo', async () => {
    const api = apiFalsa();
    const ctx = contexto({ api, device: comFoto({ capitulo: 1 }), blobs: {} });
    const node = await montar(ctx);
    botao(node, 'Abrir').click();
    await esperar();
    botao(node, 'Abrir').click();
    await esperar();

    expect(node.textContent).toContain('A fotografia foi apagada do acervo');
  });
});

describe('Álbum ilustrado: exportação', () => {
  const comFoto = (over = {}) => ({ 'album:p1:bkv_album': { fotos: [FOTO('img1', over)] } });

  function prepararDescarga() {
    const blobs = [];
    URL.createObjectURL = vi.fn((blob) => {
      blobs.push(blob);
      return 'blob:ficheiro';
    });
    const clique = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    return { blobs, clique };
  }

  it('embute as fotografias como data URL, com legenda', async () => {
    const api = apiFalsa();
    const ctx = contexto({
      api,
      device: comFoto({ capitulo: 1 }),
      blobs: { img1: new Blob(['a']) },
    });
    const node = await montar(ctx);
    botao(node, 'Abrir').click();
    await esperar();
    const { blobs, clique } = prepararDescarga();

    botao(node, 'Guardar em ficheiro').click();
    await esperar(12);

    expect(blobToDataUrl).toHaveBeenCalledWith(expect.any(Blob), 1400);
    const html = await blobs.at(-1).text();
    expect(html).toContain('src="data:image/jpeg;base64,Zm90bw=="');
    expect(html).toContain('<figcaption>1 de junho de 1954 — Chaves</figcaption>');
    expect(html).toContain('Um quintal comprido.');
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('MB'));
    clique.mockRestore();
  });

  it('sem a imagem no acervo exporta o texto e não quebra', async () => {
    const api = apiFalsa();
    const ctx = contexto({ api, device: comFoto({ capitulo: 1 }), blobs: {} });
    const node = await montar(ctx);
    botao(node, 'Abrir').click();
    await esperar();
    const { blobs, clique } = prepararDescarga();

    botao(node, 'Guardar em ficheiro').click();
    await esperar(12);

    const html = await blobs.at(-1).text();
    expect(html).toContain('Um quintal comprido.');
    expect(html).not.toContain('data:image');
    expect(html).not.toContain('<figure');
    expect(toast).not.toHaveBeenCalledWith(expect.stringContaining('Não foi possível'), 'error');
    clique.mockRestore();
  });
});
