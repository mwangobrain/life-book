// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../src/ui/feedback.js', () => ({
  toast: vi.fn(),
  confirmAction: vi.fn(async () => true),
  dialog: vi.fn(async () => 'palavra-passe-forte'),
}));

// A cifra é do browser (PBKDF2 com 600 000 voltas): nos testes basta o envelope.
vi.mock('../../src/core/crypto.js', () => ({
  sealText: vi.fn(async (texto) => ({
    v: 1,
    alg: 'AES-GCM',
    iterations: 310000,
    salt: 'c2FsdA==',
    iv: 'aXY=',
    ct: `cifrado:${texto}`,
  })),
  openText: vi.fn(async (envelope) => String(envelope.ct).replace(/^cifrado:/, '')),
}));

import { render } from '../../src/features/biblioteca.js';
import { ApiError } from '../../src/services/api.js';
import { dialog, toast } from '../../src/ui/feedback.js';
import { sealText } from '../../src/core/crypto.js';

const CATEGORIAS = [
  {
    id: 'memorias-netos',
    nome: 'Memórias para os netos',
    descricao: 'A vida contada a crianças.',
    publico: 'Netos e bisnetos, a partir dos 8 anos',
    estrutura: [
      { titulo: 'A casa onde cresci', proposito: 'O lugar da infância.' },
      { titulo: 'A escola', proposito: 'Aprender a ler.' },
    ],
    fontes: [
      { id: 'memorias', nome: 'Memórias' },
      { id: 'pessoas', nome: 'Pessoas' },
    ],
    privado: false,
    ficcao: false,
  },
  {
    id: 'diario-privado',
    nome: 'Diário privado',
    descricao: 'Entradas íntimas por data.',
    publico: 'Só o autor',
    estrutura: [
      { titulo: 'Antes de começar', proposito: 'O que este diário é.' },
      { titulo: 'Os dias', proposito: 'Entradas datadas.' },
    ],
    fontes: [{ id: 'memorias', nome: 'Memórias' }],
    privado: true,
    ficcao: false,
  },
];

const livro = (over = {}) => ({
  id: 'bkv_1',
  categoria: 'memorias-netos',
  categoriaNome: 'Memórias para os netos',
  titulo: 'Para os netos',
  publico: 'Netos',
  paginas: 40,
  fontes: ['memorias', 'pessoas'],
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

const TEXTO_GERADO =
  'A casa tinha um quintal comprido e um poço ao fundo. Aprendi ali a ler o mundo.';

const TEXTO_MELHORADO =
  'A casa do quintal era o mundo inteiro: o poço ao fundo, a mãe à porta, as tardes compridas.';

function contexto({ api, store = {} } = {}) {
  const guardado = {
    memories: [
      {
        id: 'm1',
        title: 'O poço do quintal',
        stage: 'infantil',
        date: '1954-06-01T00:00:00.000Z',
        narrative: 'A minha mãe proibiu-nos de chegar ao poço.',
        people: '',
        place: 'Chaves',
        emotions: [],
      },
      {
        id: 'm2',
        title: 'O primeiro artigo',
        stage: 'adulto',
        date: '1990-01-01T00:00:00.000Z',
        narrative: 'Publiquei sobre as ruas da cidade.',
        people: '',
        place: 'Luanda',
        emotions: [],
      },
    ],
    people: [{ name: 'Avô Chico', relation: 'avô', notes: 'Ferreiro.' }],
    ...store,
  };
  const repo = {
    all: (nome) => [...(guardado[nome] || [])],
    profile: () => ({ fullName: 'Ana Silva' }),
  };
  return { repo, sync: { api: () => api }, onLeave: () => {} };
}

function apiFalsa(over = {}) {
  return {
    booksCategories: vi.fn(async () => CATEGORIAS),
    books: vi.fn(async () => [livro()]),
    bookOne: vi.fn(async () => ({ book: livro(), chapters: [capitulo(1), capitulo(2)] })),
    createBook: vi.fn(async (body) => ({
      book: livro({ id: 'bkv_novo', titulo: body.titulo, categoria: body.categoria }),
    })),
    booksOutline: vi.fn(async () => ({
      book: livro({ id: 'bkv_novo' }),
      chapters: [capitulo(1), capitulo(2)],
    })),
    booksGenerateChapter: vi.fn(async (id, numero) => ({
      book: livro({ estado: 'em_edicao' }),
      chapter: {
        ...capitulo(numero),
        texto: TEXTO_GERADO,
        palavras: 16,
        estado: 'gerado',
        temTexto: true,
        guardado: true,
        truncado: false,
      },
    })),
    booksImproveChapter: vi.fn(async (id, numero, body) => ({
      book: livro({ estado: 'em_edicao' }),
      chapter: {
        ...capitulo(numero),
        texto: TEXTO_MELHORADO,
        palavras: 17,
        estado: 'gerado',
        temTexto: true,
        guardado: false,
        truncado: false,
      },
      usado: { rascunho: Boolean(body.rascunho), instrucao: Boolean(body.instrucao) },
    })),
    updateBookChapter: vi.fn(async (id, numero, body) => ({
      book: livro({ estado: 'em_edicao' }),
      chapter: { ...capitulo(numero), ...body, atualizadoEm: '2026-12-24T23:00:00.000Z' },
    })),
    updateBook: vi.fn(async (id, body) => ({ book: livro({ estado: body.estado }) })),
    deleteBook: vi.fn(async () => null),
    ...over,
  };
}

const esperar = async (n = 6) => {
  for (let i = 0; i < n; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

const botao = (raiz, texto) =>
  [...raiz.querySelectorAll('button')].find((b) => b.textContent.trim() === texto);

async function montar(ctx) {
  document.body.replaceChildren();
  const node = render(ctx);
  document.body.append(node);
  await esperar();
  return node;
}

beforeEach(() => {
  vi.mocked(toast).mockClear();
  vi.mocked(sealText).mockClear();
});

describe('Biblioteca: ecrã e assistente', () => {
  it('mostra as categorias em capas genéricas e os livros já criados na estante', async () => {
    const api = apiFalsa();
    const node = await montar(contexto({ api }));
    expect(node.textContent).toContain('Memórias para os netos');
    expect(node.textContent).toContain('Diário privado');
    expect(node.textContent).toContain('Para os netos');
    expect(node.querySelectorAll('li.categoria')).toHaveLength(2);
    expect(api.booksCategories).toHaveBeenCalled();
    expect(api.books).toHaveBeenCalled();

    // A sinopse vive na capa (aparece com o cursor) e a capa abre o detalhe.
    const capa = node.querySelector('.estante--categorias .capa--categoria');
    expect(capa.textContent).toContain('A vida contada a crianças.');
    expect(capa.textContent).toContain('Por escrever');
    expect(capa.querySelector('.capa__info .btn').textContent).toBe('Criar este livro');
    capa.querySelector('.capa__alvo').click();
    await esperar();
    expect(dialog).toHaveBeenCalledWith(
      expect.stringContaining('Memórias para os netos'),
      expect.any(Function),
    );
  });

  it('os livros aparecem como capas em estante, com a cor da categoria', async () => {
    const api = apiFalsa();
    const node = await montar(contexto({ api }));
    expect(node.querySelector('h2').textContent).toBe('Todos os livros');
    const estante = node.querySelector('.estante ul.estante__prateleira');
    expect(estante).toBeTruthy();

    const capa = estante.querySelector('button.capa');
    expect(capa.textContent).toContain('Para os netos');
    expect(capa.textContent).toContain('Memórias para os netos');
    expect(capa.textContent).toContain('Ana Silva');
    // A cor da capa vem da categoria por `data-cat` (o CSS guarda a paleta) — a app
    // não pode usar estilos em linha por causa da política de segurança.
    expect(capa.getAttribute('data-cat')).toBe('memorias-netos');

    // A capa abre o livro, como o botão «Abrir».
    capa.click();
    await esperar();
    expect(api.bookOne).toHaveBeenCalledWith('bkv_1');
  });

  it('o assistente escolhe público, extensão, fontes e etapas, e manda o material do acervo', async () => {
    const api = apiFalsa();
    const node = await montar(contexto({ api }));
    botao(node, 'Criar este livro').click();
    await esperar();

    const formulario = node.querySelector('form');
    expect(formulario).toBeTruthy();
    expect(formulario.querySelector('[name="titulo"]').value).toContain('Memórias para os netos');
    expect(formulario.querySelector('[name="publico"]').value).toBe(
      'Netos e bisnetos, a partir dos 8 anos',
    );
    expect(formulario.querySelectorAll('[name="fontes"]')).toHaveLength(2);
    expect(formulario.querySelectorAll('[name="etapas"]')).toHaveLength(5);

    // Só a etapa da infância: a memória da vida adulta fica de fora.
    formulario.querySelector('[name="etapas"][value="infantil"]').checked = true;
    formulario.dispatchEvent(new Event('submit'));
    await esperar();

    expect(api.createBook).toHaveBeenCalledWith(
      expect.objectContaining({
        categoria: 'memorias-netos',
        paginas: 40,
        fontes: ['memorias', 'pessoas'],
        etapas: ['infantil'],
      }),
    );
    const material = api.booksOutline.mock.calls[0][1].material;
    expect(material.memorias.map((m) => m.titulo)).toEqual(['O poço do quintal']);
    expect(material.pessoas[0].nome).toBe('Avô Chico');
    // Depois do índice, o livro abre-se com os capítulos à espera.
    expect(node.textContent).toContain('A casa do quintal');
    expect(node.textContent).toContain('Escrever');
  });

  it('sem conta ligada explica que a escrita precisa do servidor', async () => {
    const node = await montar({
      repo: { all: () => [] },
      sync: { api: () => null },
      onLeave: () => {},
    });
    expect(node.textContent).toContain('Ligar a conta em Os meus dados');
    expect(node.querySelector('li.categoria')).toBeNull();
  });
});

describe('Biblioteca: índice e editor por capítulo', () => {
  it('gera o capítulo, mostra a contagem e guarda a versão do autor', async () => {
    const api = apiFalsa();
    const node = await montar(contexto({ api }));
    botao(node, 'Abrir').click();
    await esperar();
    expect(api.bookOne).toHaveBeenCalledWith('bkv_1');

    botao(node, 'Escrever').click();
    await esperar();
    botao(node, 'Gerar').click();
    await esperar();

    expect(api.booksGenerateChapter).toHaveBeenCalledWith(
      'bkv_1',
      1,
      expect.objectContaining({ material: expect.any(Object) }),
    );
    const campo = node.querySelector('textarea');
    expect(campo.value).toBe(TEXTO_GERADO);

    campo.value = `${TEXTO_GERADO} Corrigi o nome do avô.`;
    campo.dispatchEvent(new Event('input'));
    botao(node, 'Guardar').click();
    await esperar();

    expect(api.updateBookChapter).toHaveBeenCalledWith('bkv_1', 1, {
      texto: `${TEXTO_GERADO} Corrigi o nome do avô.`,
      estado: 'revisto',
    });
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('A tua versão é a final'));
  });

  it('um capítulo acima de 2500 palavras não é guardado', async () => {
    const api = apiFalsa();
    const node = await montar(contexto({ api }));
    botao(node, 'Abrir').click();
    await esperar();
    botao(node, 'Escrever').click();
    await esperar();
    const campo = node.querySelector('textarea');
    campo.value = Array.from({ length: 2501 }, () => 'palavra').join(' ');
    botao(node, 'Guardar').click();
    await esperar();
    expect(api.updateBookChapter).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('2500'), 'error');
  });

  it('só oferece aprovar o livro quando todos os capítulos estão escritos', async () => {
    const escritos = [
      capitulo(1, { texto: 'Um.', estado: 'gerado', temTexto: true, palavras: 1 }),
      capitulo(2, { texto: 'Dois.', estado: 'gerado', temTexto: true, palavras: 1 }),
    ];
    const api = apiFalsa({
      bookOne: vi.fn(async () => ({
        book: livro({
          estado: 'em_edicao',
          capitulos: { total: 2, escritos: 2, palavras: 2 },
        }),
        chapters: escritos,
      })),
    });
    const node = await montar(contexto({ api }));
    botao(node, 'Abrir').click();
    await esperar();
    const aprovar = botao(node, 'Aprovar o livro');
    expect(aprovar).toBeTruthy();
    aprovar.click();
    await esperar();
    expect(api.updateBook).toHaveBeenCalledWith('bkv_1', { estado: 'aprovado' });
  });
});

describe('Biblioteca: Melhorar o capítulo', () => {
  it('envia o texto do editor como rascunho e põe o resultado no editor sem guardar', async () => {
    const api = apiFalsa();
    const node = await montar(contexto({ api }));
    botao(node, 'Abrir').click();
    await esperar();
    botao(node, 'Escrever').click();
    await esperar();

    const campo = node.querySelector('textarea');
    campo.value = 'Cheguei a Luanda com uma mala de cartão.';
    campo.dispatchEvent(new Event('input'));
    const pedido = botao(node, 'Melhorar')
      .closest('.editor-capítulo')
      .querySelector('[name="instrucao"]');
    expect(pedido).toBeTruthy();
    pedido.value = 'Conta a chegada em tom de conversa.';
    botao(node, 'Melhorar').click();
    await esperar();

    expect(api.booksImproveChapter).toHaveBeenCalledWith(
      'bkv_1',
      1,
      expect.objectContaining({
        instrucao: 'Conta a chegada em tom de conversa.',
        rascunho: 'Cheguei a Luanda com uma mala de cartão.',
        material: expect.any(Object),
      }),
    );
    // O resultado está no editor, com a contagem e o aviso de que não está guardado.
    expect(node.querySelector('textarea').value).toBe(TEXTO_MELHORADO);
    expect(node.textContent).toContain('19 palavras');
    expect(node.textContent).toContain('ainda não está guardada');
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('Ainda não está guardado'));

    // Guardar depois grava o texto melhorado.
    botao(node, 'Guardar').click();
    await esperar();
    expect(api.updateBookChapter).toHaveBeenCalledWith('bkv_1', 1, {
      texto: TEXTO_MELHORADO,
      estado: 'revisto',
    });
    expect(node.textContent).not.toContain('ainda não está guardada');
  });

  it('o campo é opcional: sem texto no editor vai só a instrução', async () => {
    const api = apiFalsa();
    const node = await montar(contexto({ api }));
    botao(node, 'Abrir').click();
    await esperar();
    botao(node, 'Escrever').click();
    await esperar();

    const pedido = node.querySelector('[name="instrucao"]');
    pedido.value = 'Junta a chegada a Luanda a este capítulo.';
    botao(node, 'Melhorar').click();
    await esperar();

    expect(api.booksImproveChapter).toHaveBeenCalledWith(
      'bkv_1',
      1,
      expect.objectContaining({
        instrucao: 'Junta a chegada a Luanda a este capítulo.',
        rascunho: '',
      }),
    );
    expect(node.querySelector('textarea').value).toBe(TEXTO_MELHORADO);
  });

  it('sem pedido e sem texto não chama o servidor', async () => {
    const api = apiFalsa();
    const node = await montar(contexto({ api }));
    botao(node, 'Abrir').click();
    await esperar();
    botao(node, 'Escrever').click();
    await esperar();
    botao(node, 'Melhorar').click();
    await esperar();
    expect(api.booksImproveChapter).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('o que queres melhorar'), 'error');
  });

  it('o erro do servidor aparece e o texto do editor fica como estava', async () => {
    const api = apiFalsa({
      booksImproveChapter: vi.fn(async () => {
        throw new ApiError(422, 'validation_error', 'Dados inválidos.', {
          fields: { instrucao: 'Até 600 caracteres.' },
        });
      }),
    });
    const node = await montar(contexto({ api }));
    botao(node, 'Abrir').click();
    await esperar();
    botao(node, 'Escrever').click();
    await esperar();
    const campo = node.querySelector('textarea');
    campo.value = 'O que escrevi continua aqui.';
    node.querySelector('[name="instrucao"]').value = 'Mais detalhe.';
    botao(node, 'Melhorar').click();
    await esperar();

    expect(toast).toHaveBeenCalledWith('Até 600 caracteres.', 'error');
    expect(node.querySelector('textarea').value).toBe('O que escrevi continua aqui.');
    expect(node.textContent).not.toContain('ainda não está guardada');
  });

  it('descartar volta ao texto de antes da melhoria', async () => {
    const api = apiFalsa();
    const node = await montar(contexto({ api }));
    botao(node, 'Abrir').click();
    await esperar();
    botao(node, 'Escrever').click();
    await esperar();
    const campo = node.querySelector('textarea');
    campo.value = 'Texto de antes.';
    campo.dispatchEvent(new Event('input'));
    node.querySelector('[name="instrucao"]').value = 'Torna-o mais quente.';
    botao(node, 'Melhorar').click();
    await esperar();
    expect(node.querySelector('textarea').value).toBe(TEXTO_MELHORADO);

    botao(node, 'Descartar').click();
    await esperar();
    expect(node.querySelector('textarea').value).toBe('Texto de antes.');
    expect(node.textContent).not.toContain('ainda não está guardada');
    expect(api.updateBookChapter).not.toHaveBeenCalled();
  });
});

describe('Biblioteca: livros privados', () => {
  it('sela o capítulo no dispositivo e manda só a cifra ao servidor', async () => {
    const privado = livro({
      id: 'bkv_diario',
      categoria: 'diario-privado',
      categoriaNome: 'Diário privado',
      titulo: 'Diário',
      privado: true,
      fontes: ['memorias'],
    });
    const api = apiFalsa({
      bookOne: vi.fn(async () => ({
        book: privado,
        chapters: [
          capitulo(1, { titulo: '', resumo: '' }),
          capitulo(2, { titulo: '', resumo: '' }),
        ],
      })),
      booksGenerateChapter: vi.fn(async (id, numero) => ({
        book: privado,
        chapter: {
          ...capitulo(numero, { titulo: '', resumo: '' }),
          texto: TEXTO_GERADO,
          palavras: 16,
          estado: 'gerado',
          temTexto: true,
          guardado: false,
          truncado: false,
        },
      })),
    });
    const node = await montar(contexto({ api }));
    botao(node, 'Abrir').click();
    await esperar();
    expect(node.textContent).toContain('livro privado');

    botao(node, 'Escrever').click();
    await esperar();
    botao(node, 'Gerar').click();
    await esperar();
    expect(node.querySelector('textarea').value).toBe(TEXTO_GERADO);

    botao(node, 'Selar e guardar').click();
    await esperar();

    expect(sealText).toHaveBeenCalledWith(
      expect.stringContaining(TEXTO_GERADO),
      'palavra-passe-forte',
      'livro-vivo/livro/bkv_diario/1',
    );
    const enviado = api.updateBookChapter.mock.calls[0][2];
    expect(enviado.cifrado).toMatchObject({ alg: 'AES-GCM' });
    expect(enviado.cifrado.ct).toContain(TEXTO_GERADO);
    expect(enviado.palavras).toBe(17);
    expect(enviado.estado).toBe('revisto');
    expect(enviado.texto).toBeUndefined();
  });
});

describe('Biblioteca: exportação', () => {
  it('guarda o livro em ficheiro HTML com os capítulos escritos', async () => {
    const escritos = [
      capitulo(1, { texto: 'Primeiro capítulo.', estado: 'revisto', temTexto: true, palavras: 2 }),
    ];
    const api = apiFalsa({
      bookOne: vi.fn(async () => ({ book: livro({ estado: 'aprovado' }), chapters: escritos })),
    });
    const blobs = [];
    const criar = vi.fn((blob) => {
      blobs.push(blob);
      return 'blob:livro';
    });
    URL.createObjectURL = criar;
    URL.revokeObjectURL = vi.fn();
    // O clique no link descarregaria o ficheiro; no jsdom basta saber que foi feito.
    const clique = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    const node = await montar(contexto({ api }));
    botao(node, 'Abrir').click();
    await esperar();
    botao(node, 'Guardar em ficheiro').click();
    await esperar();

    expect(criar).toHaveBeenCalled();
    const html = await blobs[0].text();
    expect(html).toContain('Para os netos');
    expect(html).toContain('Primeiro capítulo.');
    expect(html).toContain('A casa do quintal');
    expect(clique).toHaveBeenCalled();
    clique.mockRestore();
  });
});
