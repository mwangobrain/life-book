// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';

import { render } from '../../src/features/inicio.js';

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:capa');
  URL.revokeObjectURL = vi.fn();
});

function repositorio(memories = [], profile = {}) {
  return {
    all: () => [...memories],
    blob: async () => null,
    subscribe: () => () => {},
    profile: () => ({ fullName: 'Miguel Diogo Evaristo', birthDate: '1958-03-12', ...profile }),
  };
}

const memoria = (id, stage, title, narrative, date) => ({
  id,
  stage,
  title,
  narrative,
  date,
  emotions: [],
});

describe('Início', () => {
  it('põe a última memória em destaque e as anteriores na estante', () => {
    const area = render({
      repo: repositorio([
        memoria(
          'm1',
          'infantil',
          'A casa de adobe',
          'Paredes de adobe e um quintal.',
          '2026-12-01',
        ),
        memoria(
          'm2',
          'adulto',
          'O primeiro emprego',
          'Entrei na oficina aos vinte e um.',
          '2026-12-10',
        ),
        memoria('m3', 'juventude', 'A primeira casa', 'Mudámos em setembro.', '2026-12-05'),
      ]),
      onLeave: () => {},
    });

    const destaque = area.querySelector('.destaque');
    expect(destaque).not.toBeNull();
    expect(destaque.textContent).toContain('O primeiro emprego');
    expect(destaque.textContent).toContain('Entrei na oficina');
    expect(destaque.querySelector('.capa-memoria')).not.toBeNull();
    expect(destaque.querySelector('.capa-memoria').dataset.etapa).toBe('adulto');

    // As outras duas ficam na estante, não repetidas no destaque.
    const estante = [...area.querySelectorAll('.estante-memoria .capa-memoria')];
    expect(estante).toHaveLength(2);
    expect(estante.map((c) => c.textContent)).toEqual([
      expect.stringContaining('A primeira casa'),
      expect.stringContaining('A casa de adobe'),
    ]);
    expect(area.textContent).toContain('Escritas há pouco');
  });

  it('não mostra estante quando só existe uma memória', () => {
    const area = render({
      repo: repositorio([memoria('m1', 'infantil', 'A casa', 'Texto.', '2026-12-01')]),
      onLeave: () => {},
    });
    expect(area.querySelector('.destaque')).not.toBeNull();
    expect(area.querySelector('.estante-memoria')).toBeNull();
  });

  it('convida a começar quando o livro está vazio', () => {
    const area = render({ repo: repositorio([]), onLeave: () => {} });
    expect(area.textContent).toContain('Por onde começar?');
    expect(area.querySelector('.destaque')).toBeNull();
  });
});
