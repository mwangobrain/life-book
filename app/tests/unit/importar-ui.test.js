// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../src/ui/feedback.js', () => ({
  toast: vi.fn(),
  confirmAction: vi.fn(async () => true),
  dialog: vi.fn(async () => null),
}));

import { render, rascunhosDePropostas } from '../../src/features/importar.js';
import { toast } from '../../src/ui/feedback.js';

const esperar = async (n = 10) => {
  for (let i = 0; i < n; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

const botao = (raiz, texto) =>
  [...raiz.querySelectorAll('button')].find((b) => b.textContent.trim() === texto);

/** Repositório em memória, com as mesmas operações que a app usa. */
function repositorio(inicial = {}) {
  const dados = { memories: [], rascunhos: [], ...inicial };
  const ouvintes = new Set();
  const avisar = () => ouvintes.forEach((fn) => fn());
  return {
    dados,
    all: (nome) => [...(dados[nome] || [])],
    get: (nome, id) => (dados[nome] || []).find((r) => r.id === id) || null,
    commit: async ({ put = [], remove = [] } = {}) => {
      put.forEach(([nome, registo]) => {
        const lista = dados[nome] || (dados[nome] = []);
        const i = lista.findIndex((r) => r.id === registo.id);
        if (i >= 0) lista[i] = registo;
        else lista.push(registo);
      });
      remove.forEach(([nome, id]) => {
        dados[nome] = (dados[nome] || []).filter((r) => r.id !== id);
      });
      avisar();
    },
    subscribe: (fn) => {
      ouvintes.add(fn);
      return () => ouvintes.delete(fn);
    },
  };
}

function contexto(repo, api) {
  return {
    repo,
    sync: { api: () => api },
    onLeave: () => {},
    profileId: 'p1',
    drafts: new Map(),
  };
}

const PROPOSTAS = [
  {
    titulo: 'O poço do quintal',
    etapa: 'infantil',
    narrativa: 'A minha mãe proibiu-nos de chegar ao poço, e nós íamos às escondidas.',
    pessoas: 'Mãe',
    lugar: 'Chaves',
    bens: '',
    emocoes: ['medo'],
    ano: '1954',
    mes: '',
    dia: '',
    nota: '',
  },
];

beforeEach(() => {
  document.body.replaceChildren();
  vi.clearAllMocks();
});

describe('Importar memórias', () => {
  it('divide o texto colado em rascunhos guardados no perfil', async () => {
    const repo = repositorio();
    const api = {
      importStructure: vi.fn(async () => ({ memorias: PROPOSTAS })),
    };
    const node = render(contexto(repo, api));
    document.body.append(node);
    await esperar();

    const texto = node.querySelector('textarea');
    texto.value = 'A minha mãe proibiu-nos de chegar ao poço. '.repeat(10);
    botao(node, 'Dividir em memórias').click();

    await vi.waitFor(() => expect(repo.dados.rascunhos).toHaveLength(1));
    expect(api.importStructure).toHaveBeenCalledTimes(1);
    const enviado = api.importStructure.mock.calls[0][0];
    expect(enviado.texto).toContain('poço');
    await vi.waitFor(() =>
      expect(node.querySelector('[name="titulo"]').value).toBe('O poço do quintal'),
    );
    expect(node.textContent).toContain('1 memória em rascunho');
  });

  it('um rascunho revisto entra no livro e sai da lista', async () => {
    const repo = repositorio();
    const [rascunho] = rascunhosDePropostas(PROPOSTAS);
    await repo.commit({ put: [['rascunhos', rascunho]] });
    const node = render(contexto(repo, {}));
    document.body.append(node);
    await esperar();

    const cartao = node.querySelector('.rascunho');
    expect(cartao.querySelector('[name="titulo"]').value).toBe('O poço do quintal');
    expect(cartao.textContent).toContain('1954');
    botao(cartao, 'Guardar no livro').click();

    await vi.waitFor(() => expect(repo.dados.memories).toHaveLength(1));
    expect(repo.dados.memories[0]).toMatchObject({
      title: 'O poço do quintal',
      stage: 'infantil',
      source: 'importacao',
      people: 'Mãe',
      place: 'Chaves',
    });
    expect(repo.dados.memories[0].narrative).toContain('poço');
    expect(repo.dados.memories[0].happenedAt).toBe('1954-01-01');
    expect(repo.dados.rascunhos).toHaveLength(0);
    await vi.waitFor(() => expect(node.textContent).toContain('Não há rascunhos à espera'));
  });

  it('o autor pode corrigir o título e o texto antes de guardar', async () => {
    const repo = repositorio();
    const [rascunho] = rascunhosDePropostas(PROPOSTAS);
    await repo.commit({ put: [['rascunhos', rascunho]] });
    const node = render(contexto(repo, {}));
    document.body.append(node);
    await esperar();

    const cartao = node.querySelector('.rascunho');
    const titulo = cartao.querySelector('[name="titulo"]');
    titulo.value = 'As escondidas no poço';
    const narrativa = cartao.querySelector('[name="narrativa"]');
    narrativa.value = 'A minha mãe proibiu, mas eu ia sempre ao poço ao fim da tarde.';
    botao(cartao, 'Guardar no livro').click();

    await vi.waitFor(() => expect(repo.dados.memories).toHaveLength(1));
    expect(repo.dados.memories[0].title).toBe('As escondidas no poço');
    expect(repo.dados.memories[0].narrative).toContain('fim da tarde');
  });

  it('«Descartar todos» apaga os rascunhos e não escreve memórias', async () => {
    const repo = repositorio();
    const lista = rascunhosDePropostas([...PROPOSTAS, { ...PROPOSTAS[0], titulo: 'A escola' }]);
    await repo.commit({ put: lista.map((r) => ['rascunhos', r]) });
    const node = render(contexto(repo, {}));
    document.body.append(node);
    await esperar();

    botao(node, 'Descartar todos').click();
    await vi.waitFor(() => expect(repo.dados.rascunhos).toHaveLength(0));
    expect(repo.dados.memories).toHaveLength(0);
  });

  it('«Guardar todos» passa cada rascunho ao livro', async () => {
    const repo = repositorio();
    const lista = rascunhosDePropostas([...PROPOSTAS, { ...PROPOSTAS[0], titulo: 'A escola' }]);
    await repo.commit({ put: lista.map((r) => ['rascunhos', r]) });
    const node = render(contexto(repo, {}));
    document.body.append(node);
    await esperar();

    botao(node, 'Guardar todos').click();
    await vi.waitFor(() => expect(repo.dados.memories).toHaveLength(2));
    expect(repo.dados.memories.map((m) => m.title).sort()).toEqual([
      'A escola',
      'O poço do quintal',
    ]);
    expect(repo.dados.rascunhos).toHaveLength(0);
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('2 memórias guardadas'));
  });

  it('sem conta ligada explica que a divisão precisa do servidor', async () => {
    const repo = repositorio();
    const node = render(contexto(repo, null));
    document.body.append(node);
    await esperar();
    const texto = node.querySelector('textarea');
    texto.value = 'Um texto suficientemente longo para pedir a divisão em memórias. '.repeat(5);
    botao(node, 'Dividir em memórias').click();
    await vi.waitFor(() =>
      expect(toast).toHaveBeenCalledWith(expect.stringContaining('Liga a conta'), 'error'),
    );
    expect(repo.dados.rascunhos).toHaveLength(0);
  });

  it('um texto curto não é enviado ao servidor', async () => {
    const repo = repositorio();
    const api = { importStructure: vi.fn() };
    const node = render(contexto(repo, api));
    document.body.append(node);
    await esperar();
    node.querySelector('textarea').value = 'Foi bom.';
    botao(node, 'Dividir em memórias').click();
    await vi.waitFor(() =>
      expect(toast).toHaveBeenCalledWith(expect.stringContaining('curto para dividir'), 'error'),
    );
    expect(api.importStructure).not.toHaveBeenCalled();
  });
});
