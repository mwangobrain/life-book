// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../src/ui/feedback.js', () => ({
  toast: vi.fn(),
  confirmAction: vi.fn(async () => true),
  dialog: vi.fn(async () => 'palavra-passe-forte'),
}));
vi.mock('../../src/services/platform.js', () => ({ saveFile: vi.fn(async () => true) }));

import { render } from '../../src/features/biblioteca.js';
import { saveFile } from '../../src/services/platform.js';
import { toast } from '../../src/ui/feedback.js';

const CATEGORIA = {
  id: 'memorias-netos',
  nome: 'Memórias para os netos',
  descricao: 'A vida contada a crianças.',
  publico: 'Netos',
  estrutura: [{ titulo: 'A casa onde cresci', proposito: 'O lugar da infância.' }],
  fontes: [{ id: 'memorias', nome: 'Memórias' }],
  privado: false,
  ficcao: false,
};

const LIVRO = {
  id: 'bkv_1',
  categoria: 'memorias-netos',
  categoriaNome: 'Memórias para os netos',
  titulo: 'Para os netos',
  publico: 'Netos',
  paginas: 40,
  fontes: ['memorias'],
  etapas: [],
  estado: 'aprovado',
  privado: false,
  ficcao: false,
  criadoEm: '2026-12-24T22:00:00.000Z',
  atualizadoEm: '2026-12-24T22:00:00.000Z',
  aprovadoEm: '2026-12-24T23:00:00.000Z',
  capitulos: { total: 1, escritos: 1, palavras: 12 },
};

const CAPITULOS = [
  {
    numero: 1,
    titulo: 'A casa do quintal',
    resumo: '',
    texto: 'Era uma casa de adobe, com um poço ao fundo e a mãe à porta.',
    palavras: 12,
    estado: 'revisto',
    ficcao: false,
    temTexto: true,
    atualizadoEm: '2026-12-24T22:00:00.000Z',
  },
];

const api = {
  booksCategories: vi.fn(async () => [CATEGORIA]),
  books: vi.fn(async () => [LIVRO]),
  bookOne: vi.fn(async () => ({ book: LIVRO, chapters: CAPITULOS })),
};

const ctx = {
  repo: { all: () => [], profile: () => ({ fullName: 'Ana Silva' }) },
  sync: { api: () => api },
  onLeave: () => {},
};

const esperar = async (n = 8) => {
  for (let i = 0; i < n; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

const botao = (raiz, texto) =>
  [...raiz.querySelectorAll('button')].find((b) => b.textContent.trim() === texto);

async function abrirLivro() {
  document.body.replaceChildren();
  const node = render(ctx);
  document.body.append(node);
  await esperar();
  botao(node, 'Abrir').click();
  await esperar();
  return node;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('Biblioteca: exportar o livro em PDF e ePub', () => {
  it('descarrega um PDF com o texto do capítulo', async () => {
    const node = await abrirLivro();
    botao(node, 'Descarregar PDF').click();
    await esperar();
    expect(saveFile).toHaveBeenCalledTimes(1);
    const [nome, bytes, tipo] = saveFile.mock.calls[0];
    expect(nome).toBe('Para os netos.pdf');
    expect(tipo).toBe('application/pdf');
    expect(bytes).toBeInstanceOf(Uint8Array);
    const cabeca = String.fromCharCode(...bytes.slice(0, 5));
    expect(cabeca).toBe('%PDF-');
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('PDF do livro guardado'));
  });

  it('descarrega um ePub que se abre num leitor', async () => {
    const node = await abrirLivro();
    botao(node, 'Descarregar ePub').click();
    await esperar();
    expect(saveFile).toHaveBeenCalledTimes(1);
    const [nome, bytes, tipo] = saveFile.mock.calls[0];
    expect(nome).toBe('Para os netos.epub');
    expect(tipo).toBe('application/epub+zip');
    expect(new TextDecoder().decode(bytes)).toContain('application/epub+zip');
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('ePub do livro guardado'));
  });

  it('sem capítulos escritos avisa em vez de descarregar um livro vazio', async () => {
    api.bookOne.mockResolvedValueOnce({
      book: { ...LIVRO, capitulos: { total: 1, escritos: 0, palavras: 0 } },
      chapters: [{ ...CAPITULOS[0], texto: '', estado: 'vazio', temTexto: false }],
    });
    const node = await abrirLivro();
    botao(node, 'Descarregar PDF').click();
    await esperar();
    expect(saveFile).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('Ainda não há capítulos'), 'error');
  });
});
