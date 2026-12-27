// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';

import { render } from '../../src/features/bens.js';

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:bem');
  URL.revokeObjectURL = vi.fn();
});

function repositorio(bens = [], memories = [], comBlob = false) {
  return {
    all: (nome) => (nome === 'bens' ? [...bens] : nome === 'memories' ? [...memories] : []),
    get: (nome, id) => bens.find((b) => b.id === id) || null,
    blob: async () => (comBlob ? new Blob(['foto'], { type: 'image/jpeg' }) : null),
    subscribe: () => () => {},
    profile: () => ({ fullName: 'Miguel' }),
  };
}

const bem = (id, label, extra = {}) => ({
  id,
  label,
  category: 'outros',
  status: 'em_uso',
  createdAt: '2026-12-01T10:00:00.000Z',
  ...extra,
});

const pagina = (repo) => render({ repo, onLeave: () => {} }, new URLSearchParams());

describe('bens materiais em cartões', () => {
  it('mostra cada bem num cartão, com a categoria e o estado', () => {
    const area = pagina(
      repositorio([
        bem('b1', 'A bicicleta azul', { category: 'automóvel', status: 'guardado' }),
        bem('b2', 'A casa da praia', { category: 'casa' }),
      ]),
    );
    const cartoes = [...area.querySelectorAll('.bem-cartao')];
    expect(cartoes).toHaveLength(2);
    expect(cartoes[0].dataset.categoria).toBe('automóvel');
    expect(cartoes[0].textContent).toContain('A bicicleta azul');
    expect(cartoes[0].textContent).toContain('Automóvel');
    expect(cartoes[0].textContent).toContain('Guardado');
    expect(area.textContent).toContain('2 bens mostrados');
  });

  it('põe a fotografia no cartão quando o bem tem uma', async () => {
    const area = pagina(repositorio([bem('b1', 'A bicicleta', { imageId: 'img_1' })], [], true));
    await new Promise((resolve) => setTimeout(resolve, 20));
    const cartao = area.querySelector('.bem-cartao');
    expect(cartao.querySelector('.photo img')).not.toBeNull();
    expect(cartao.querySelector('.bem-cartao__vazio')).toBeNull();
  });

  it('desenha a inicial quando o bem ainda não tem fotografia', () => {
    const area = pagina(repositorio([bem('b1', 'O relógio do meu avô')]));
    const vazio = area.querySelector('.bem-cartao__vazio');
    expect(vazio).not.toBeNull();
    expect(vazio.querySelector('.bem-cartao__letra').textContent).toBe('O');
    expect(area.textContent).toContain('1 bem mostrado');
    expect(area.textContent).toContain('0 com fotografia');
  });

  it('conta as memórias ligadas em cada cartão', () => {
    const area = pagina(
      repositorio(
        [bem('b1', 'primeira bicicleta')],
        [
          {
            id: 'm1',
            stage: 'infantil',
            title: 'A bicicleta',
            narrative: 'Ganhei a primeira bicicleta em maio.',
            date: '2026-12-01T10:00:00.000Z',
            emotions: [],
          },
        ],
      ),
    );
    expect(area.textContent).toContain('1 memória ligada');
  });

  it('diz quando ainda não há bens', () => {
    const area = pagina(repositorio([]));
    expect(area.textContent).toContain('Ainda não há bens.');
  });
});
