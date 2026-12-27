// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../src/ui/feedback.js', () => ({
  toast: vi.fn(),
  confirmAction: vi.fn(async () => true),
  dialog: vi.fn(async () => null),
}));

import { render } from '../../src/features/biblioteca.js';
import { toast } from '../../src/ui/feedback.js';

const CATEGORIA = {
  id: 'memorias-netos',
  nome: 'Memórias para os netos',
  descricao: 'A vida contada a crianças.',
  publico: 'Netos',
  estrutura: [{ titulo: 'A casa', proposito: 'Infância.' }],
  fontes: [{ id: 'memorias', nome: 'Memórias' }],
  privado: false,
  ficcao: false,
};

const livroCriado = (over = {}) => ({
  id: 'bkv_novo',
  categoria: 'personalizado',
  categoriaNome: 'Livro do zero',
  titulo: 'Cartas que nunca enviei',
  publico: 'A minha família',
  paginas: 40,
  fontes: ['memorias'],
  etapas: [],
  estado: 'rascunho',
  privado: false,
  ficcao: false,
  criadoEm: '2026-12-27T10:00:00.000Z',
  atualizadoEm: '2026-12-27T10:00:00.000Z',
  aprovadoEm: '',
  capitulos: { total: 1, escritos: 0, palavras: 0 },
  ...over,
});

const CAPITULO = {
  numero: 1,
  titulo: 'Tudo começa em Luanda',
  resumo: '',
  texto: '',
  palavras: 0,
  estado: 'vazio',
  ficcao: false,
  temTexto: false,
  atualizadoEm: '2026-12-27T10:00:00.000Z',
};

function apiFalsa(over = {}) {
  return {
    booksCategories: vi.fn(async () => [CATEGORIA]),
    books: vi.fn(async () => []),
    createBook: vi.fn(async (body) => ({ book: livroCriado({ titulo: body.titulo }) })),
    booksOutline: vi.fn(async () => ({
      book: livroCriado({ estado: 'em_edicao', capitulos: { total: 1, escritos: 0, palavras: 0 } }),
      chapters: [CAPITULO],
    })),
    bookOne: vi.fn(async () => ({ book: livroCriado(), chapters: [CAPITULO] })),
    booksImport: vi.fn(async (body) => ({
      book: {
        ...livroCriado({ titulo: body.titulo }),
        categoria: 'importado',
        categoriaNome: 'Livro trazido',
        estado: 'aprovado',
        capitulos: { total: 2, escritos: 2, palavras: 300 },
      },
    })),
    importExtract: vi.fn(async () => ({ texto: 'Texto lido do PDF. '.repeat(40) })),
    ...over,
  };
}

const ctx = (api) => ({
  repo: {
    all: () => [],
    profile: () => ({ fullName: 'Ana Silva' }),
  },
  sync: { api: () => api },
  onLeave: () => {},
});

const esperar = async (n = 12) => {
  for (let i = 0; i < n; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

const botao = (raiz, texto) =>
  [...raiz.querySelectorAll('button')].find((b) => b.textContent.trim() === texto);

async function montar(api) {
  document.body.replaceChildren();
  const node = render(ctx(api));
  document.body.append(node);
  await esperar();
  return node;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('Biblioteca: criar um livro do zero', () => {
  it('o formulário editorial vai no pedido, e o índice é pedido a seguir', async () => {
    const api = apiFalsa();
    const node = await montar(api);
    botao(node, 'Criar um livro do zero').click();
    await esperar();
    expect(node.textContent).toContain('Fora das doze categorias');

    const form = node.querySelector('form');
    const preencher = (nome, valor) => {
      const campo = form.querySelector(`[name="${nome}"]`);
      campo.value = valor;
      campo.dispatchEvent(new Event('input', { bubbles: true }));
    };
    preencher('titulo', 'Cartas que nunca enviei');
    preencher('tema', 'Cartas a pessoas que já morreram.');
    preencher('publico', 'A minha família');
    preencher('tom', 'literario');
    preencher('incluir', 'A minha mãe.');
    preencher('excluir', 'Nada do trabalho.');
    form.querySelector('button[type=submit], .btn.primary').click();
    await vi.waitFor(() => expect(api.createBook).toHaveBeenCalled());

    const pedido = api.createBook.mock.calls[0][0];
    expect(pedido.categoria).toBe('personalizado');
    expect(pedido.briefing).toMatchObject({
      tema: 'Cartas a pessoas que já morreram.',
      tom: 'literario',
      incluir: 'A minha mãe.',
      excluir: 'Nada do trabalho.',
    });
    await vi.waitFor(() => expect(api.booksOutline).toHaveBeenCalled());
    await vi.waitFor(() => expect(node.textContent).toContain('Tudo começa em Luanda'));
  });

  it('sem tema o formulário não deixa seguir', async () => {
    const api = apiFalsa();
    const node = await montar(api);
    botao(node, 'Criar um livro do zero').click();
    await esperar();
    const form = node.querySelector('form');
    form.querySelector('[name="titulo"]').value = 'Um livro';
    form.querySelector('[name="publico"]').value = 'Eu';
    form.querySelector('.btn.primary').click();
    await new Promise((r) => setTimeout(r, 10));
    expect(api.createBook).not.toHaveBeenCalled();
  });
});

describe('Biblioteca: trazer um livro já escrito', () => {
  it('lê o ficheiro de texto e entrega-o ao servidor com o título', async () => {
    const api = apiFalsa();
    const node = await montar(api);
    botao(node, 'Trazer um livro já escrito').click();
    await esperar();
    const form = node.querySelector('form');
    form.querySelector('[name="titulo"]').value = 'A minha vida';
    const entrada = form.querySelector('input[type=file]');
    const ficheiro = new File(['Capítulo 1\n\nA casa era de adobe.'], 'livro.txt', {
      type: 'text/plain',
    });
    Object.defineProperty(entrada, 'files', { value: [ficheiro] });
    form.querySelector('.btn.primary').click();

    await vi.waitFor(() => expect(api.booksImport).toHaveBeenCalled());
    const pedido = api.booksImport.mock.calls[0][0];
    expect(pedido.titulo).toBe('A minha vida');
    expect(pedido.texto).toContain('A casa era de adobe');
    expect(api.importExtract).not.toHaveBeenCalled();
    await vi.waitFor(() =>
      expect(toast).toHaveBeenCalledWith(expect.stringContaining('entrou na biblioteca')),
    );
  });

  it('um PDF passa pelo servidor para ser lido', async () => {
    const api = apiFalsa();
    const node = await montar(api);
    botao(node, 'Trazer um livro já escrito').click();
    await esperar();
    const form = node.querySelector('form');
    form.querySelector('[name="titulo"]').value = 'Livro antigo';
    const entrada = form.querySelector('input[type=file]');
    const ficheiro = new File(['%PDF-1.4 falso'], 'livro.pdf', { type: 'application/pdf' });
    Object.defineProperty(entrada, 'files', { value: [ficheiro] });
    form.querySelector('.btn.primary').click();

    await vi.waitFor(() => expect(api.importExtract).toHaveBeenCalled());
    await vi.waitFor(() => expect(api.booksImport).toHaveBeenCalled());
    expect(api.booksImport.mock.calls[0][0].texto).toContain('Texto lido do PDF');
  });

  it('sem ficheiro escolhido diz o que falta', async () => {
    const api = apiFalsa();
    const node = await montar(api);
    botao(node, 'Trazer um livro já escrito').click();
    await esperar();
    const form = node.querySelector('form');
    form.querySelector('[name="titulo"]').value = 'Sem ficheiro';
    form.querySelector('.btn.primary').click();
    await new Promise((r) => setTimeout(r, 10));
    expect(api.booksImport).not.toHaveBeenCalled();
  });
});
