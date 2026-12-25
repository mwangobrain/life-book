// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../src/ui/feedback.js', () => ({
  toast: vi.fn(),
  confirmAction: vi.fn(async () => true),
  dialog: vi.fn(async () => 'x'),
}));

import { render } from '../../src/features/pergunta.js';

function contexto({ memories = [], drafts = new Map() } = {}) {
  const store = { memories: [...memories] };
  const repo = {
    all: (nome) => [...(store[nome] || [])],
    get: (nome, id) => (store[nome] || []).find((r) => r.id === id) || null,
    profile: () => ({ fullName: 'Ana Silva', birthDate: '1940-05-10' }),
    subscribe: () => () => {},
    blob: async () => null,
    commits: [],
    async commit({ put = [] }) {
      put.forEach(([nome, record]) => {
        store[nome] = (store[nome] || []).filter((r) => r.id !== record.id);
        store[nome].push({ ...record });
        repo.commits.push({ nome, record });
      });
    },
  };
  return {
    repo,
    drafts,
    sync: { api: () => null },
    onLeave: () => {},
    store,
  };
}

async function esperar(condicao) {
  await vi.waitFor(() => {
    if (!condicao()) throw new Error('ainda não');
  });
}

const campo = (node, nome) => node.querySelector(`[name="${nome}"]`);

function preencher(node, valores) {
  Object.entries(valores).forEach(([nome, valor]) => {
    const controlo = campo(node, nome);
    if (typeof valor === 'boolean') controlo.checked = valor;
    else controlo.value = valor;
    controlo.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('pergunta: quando aconteceu', () => {
  beforeEach(() => {
    document.body.replaceChildren();
  });

  it('guarda dia, mês e ano e a marca de exatidão', async () => {
    const ctx = contexto();
    const node = render(ctx, new URLSearchParams(''));
    document.body.append(node);

    preencher(node, {
      title: 'O primeiro artigo',
      narrative: 'Publiquei sobre as ruas da cidade.',
      ano: '1990',
      mes: '3',
      dia: '5',
    });
    campo(node, 'dataAproximada').checked = false;

    node.querySelector('form').dispatchEvent(new Event('submit'));
    await esperar(() => ctx.repo.commits.length > 0);

    const memory = ctx.repo.commits[0].record;
    expect(memory.happenedAt).toBe('1990-03-05');
    expect(memory.happenedPrecision).toBe('dia');
    expect(memory.happenedEstimated).toBe(false);
    // A data de escrita continua a ser a de hoje, separada do acontecimento.
    expect(memory.date).not.toBe('1990-03-05');
  });

  it('só com o ano a data fica aproximada, mesmo com a caixa desmarcada', async () => {
    const ctx = contexto();
    const node = render(ctx, new URLSearchParams(''));
    document.body.append(node);

    preencher(node, {
      title: 'A casa do quintal',
      narrative: 'Uma casa com um poço ao fundo.',
      ano: '1962',
    });
    campo(node, 'dataAproximada').checked = false;

    node.querySelector('form').dispatchEvent(new Event('submit'));
    await esperar(() => ctx.repo.commits.length > 0);

    const memory = ctx.repo.commits[0].record;
    expect(memory.happenedAt).toBe('1962-01-01');
    expect(memory.happenedPrecision).toBe('ano');
    expect(memory.happenedEstimated).toBe(true);
  });

  it('sem ano não há data e a memória continua a poder ser guardada', async () => {
    const ctx = contexto();
    const node = render(ctx, new URLSearchParams(''));
    document.body.append(node);

    preencher(node, {
      title: 'Sem data',
      narrative: 'Não me lembro do ano.',
    });

    node.querySelector('form').dispatchEvent(new Event('submit'));
    await esperar(() => ctx.repo.commits.length > 0);

    const memory = ctx.repo.commits[0].record;
    expect(memory.happenedAt).toBeUndefined();
  });

  it('dia sem mês é recusado com uma frase clara e nada é gravado', async () => {
    const ctx = contexto();
    const node = render(ctx, new URLSearchParams(''));
    document.body.append(node);

    preencher(node, {
      title: 'Data incompleta',
      narrative: 'Um dia de março.',
      ano: '1970',
      dia: '12',
    });

    node.querySelector('form').dispatchEvent(new Event('submit'));
    await esperar(() => node.querySelector('.form-error').textContent.length > 0);

    expect(node.querySelector('.form-error').textContent).toContain('mês');
    expect(ctx.repo.commits).toHaveLength(0);
  });

  it('31 de fevereiro é recusado', async () => {
    const ctx = contexto();
    const node = render(ctx, new URLSearchParams(''));
    document.body.append(node);

    preencher(node, {
      title: 'Data impossível',
      narrative: 'Não existe.',
      ano: '1970',
      mes: '2',
      dia: '31',
    });

    node.querySelector('form').dispatchEvent(new Event('submit'));
    await esperar(() => node.querySelector('.form-error').textContent.length > 0);
    expect(ctx.repo.commits).toHaveLength(0);
  });

  it('ao editar, os campos mostram a data que já estava guardada', () => {
    const ctx = contexto({
      memories: [
        {
          id: 'm1',
          stage: 'adulto',
          title: 'O primeiro artigo',
          narrative: 'Publiquei sobre as ruas da cidade.',
          people: '',
          place: '',
          bens: '',
          emotions: [],
          date: '2026-01-01T00:00:00.000Z',
          happenedAt: '1990-03-01',
          happenedPrecision: 'mes',
          happenedEstimated: true,
        },
      ],
    });
    const node = render(ctx, new URLSearchParams('editar=m1'));
    document.body.append(node);

    expect(campo(node, 'ano').value).toBe('1990');
    expect(campo(node, 'mes').value).toBe('3');
    expect(campo(node, 'dia').value).toBe('');
    expect(campo(node, 'dataAproximada').checked).toBe(true);
  });
});
