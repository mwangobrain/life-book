// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../src/ui/feedback.js', () => ({
  toast: vi.fn(),
  confirmAction: vi.fn(async () => true),
  dialog: vi.fn(async () => null),
}));

import { GRUPOS, geracoes, grupoDe, nomesDosPais, porGrupo } from '../../src/core/family.js';
import { render } from '../../src/features/pessoas.js';
import { cleanRecord } from '../../src/core/schema.js';

const pessoa = (id, nome, extra = {}) => ({
  id,
  updatedAt: '2026-12-27T10:00:00.000Z',
  createdAt: '2026-12-27T10:00:00.000Z',
  name: nome,
  relation: '',
  status: 'vivo',
  birth_date: '',
  death_date: '',
  notes: '',
  inBook: true,
  grupo: 'familia',
  parents: [],
  imageId: '',
  ...extra,
});

describe('gerações da família', () => {
  it('põe as raízes no alto e desce pelos filhos', () => {
    const pessoas = [
      pessoa('ava', 'Avó Amélia'),
      pessoa('mae', 'Mãe Rosa', { parents: ['ava'] }),
      pessoa('filho', 'Kiala', { parents: ['mae'] }),
    ];
    const { niveis, porId } = geracoes(pessoas);
    expect(niveis[0]).toEqual(['ava']);
    expect(niveis[1]).toEqual(['mae']);
    expect(niveis[2]).toEqual(['filho']);
    expect(nomesDosPais(porId.get('filho'), porId)).toEqual(['Mãe Rosa']);
  });

  it('não gira para sempre com dados estragados', () => {
    const pessoas = [pessoa('a', 'A', { parents: ['b'] }), pessoa('b', 'B', { parents: ['a'] })];
    const { niveis } = geracoes(pessoas);
    expect(niveis.flat().sort()).toEqual(['a', 'b']);
  });

  it('ignora pais que não existem e a própria pessoa', () => {
    const pessoas = [pessoa('x', 'X', { parents: ['zzz', 'x'] })];
    const { niveis } = geracoes(pessoas);
    expect(niveis[0]).toEqual(['x']);
  });

  it('agrupa por famílias, amigos, colegas e outros', () => {
    const pessoas = [
      pessoa('1', 'Mãe'),
      pessoa('2', 'Zé', { grupo: 'amigos' }),
      pessoa('3', 'Dona Benta', { grupo: 'inventado' }),
    ];
    expect(grupoDe({ grupo: 'inventado' })).toBe('familia');
    const grupos = porGrupo(pessoas);
    expect(grupos.map((g) => g.nome)).toEqual(GRUPOS.map((g) => g.nome));
    expect(grupos[0].pessoas.map((p) => p.name)).toEqual(['Dona Benta', 'Mãe']);
    expect(grupos[1].pessoas.map((p) => p.name)).toEqual(['Zé']);
  });
});

describe('ecrã de Pessoas', () => {
  function contexto(pessoas) {
    return {
      repo: {
        all: (nome) => (nome === 'people' ? [...pessoas] : []),
        get: (nome, id) => (nome === 'people' ? pessoas.find((p) => p.id === id) : null),
        blob: async () => null,
        commit: vi.fn(async () => {}),
        subscribe: () => () => {},
      },
      sync: { api: () => null },
      onLeave: () => {},
      drafts: new Map(),
    };
  }

  beforeEach(() => {
    document.body.replaceChildren();
  });

  it('desenha a família em gerações e os amigos em círculo', async () => {
    const pessoas = [
      pessoa('ava', 'Avó Amélia'),
      pessoa('mae', 'Mãe Rosa', { parents: ['ava'] }),
      pessoa('amigo', 'Zé Kiala', { grupo: 'amigos' }),
    ];
    const node = render(contexto(pessoas), new URLSearchParams());
    document.body.append(node);
    await new Promise((r) => setTimeout(r, 5));

    expect(node.textContent).toContain('Famílias');
    expect(node.textContent).toContain('Amigos');
    expect(node.querySelectorAll('.geracao')).toHaveLength(2);
    expect(node.querySelector('.geracao[data-nivel="0"]').textContent).toContain('Avó Amélia');
    expect(node.querySelector('.geracao[data-nivel="1"]').textContent).toContain('Mãe Rosa');
    expect(node.querySelector('.circulo').textContent).toContain('Zé Kiala');
    // A ficha abre no próprio cartão, com a filiação escrita.
    expect(node.textContent).toContain('filho(a) de Avó Amélia');
    expect(node.querySelectorAll('details.pessoa-no').length).toBe(3);
  });

  it('o formulário deixa escolher o grupo e os pais', async () => {
    const pessoas = [pessoa('ava', 'Avó Amélia')];
    const node = render(contexto(pessoas), new URLSearchParams());
    document.body.append(node);
    await new Promise((r) => setTimeout(r, 5));
    const form = node.querySelector('form');
    expect(form.querySelector('[name="grupo"]')).toBeTruthy();
    expect(form.textContent).toContain('Filho(a) de');
    expect(form.textContent).toContain('Avó Amélia');
    expect(form.querySelector('[name="photo"]')).toBeTruthy();
  });

  it('o registo da pessoa guarda grupo e pais', () => {
    const registo = cleanRecord('people', pessoa('p', 'Ana', { grupo: 'colegas', parents: ['x'] }));
    expect(registo.grupo).toBe('colegas');
    expect(registo.parents).toEqual(['x']);
  });
});
