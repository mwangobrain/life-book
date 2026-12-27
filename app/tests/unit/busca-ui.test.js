// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';

import { render } from '../../src/features/busca.js';

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:capa');
  URL.revokeObjectURL = vi.fn();
});

function repositorio(memories = []) {
  const ouvintes = new Set();
  return {
    all: () => [...memories],
    get: (nome, id) => memories.find((m) => m.id === id) || null,
    blob: async () => null,
    subscribe: (fn) => {
      ouvintes.add(fn);
      return () => ouvintes.delete(fn);
    },
    profile: () => ({ fullName: 'Ana Silva' }),
  };
}

const memoria = (id, stage, title, narrative, extra = {}) => ({
  id,
  stage,
  title,
  narrative,
  date: '2026-12-20T10:00:00.000Z',
  emotions: [],
  ...extra,
});

const buscar = (repo, q) =>
  render({ repo, onLeave: () => {} }, new URLSearchParams(q ? { q } : {}));

describe('busca em estantes', () => {
  it('agrupa os resultados por etapa, com uma capa por memória', () => {
    const area = buscar(
      repositorio([
        memoria('m1', 'infantil', 'O quintal', 'Brincávamos no quintal até anoitecer.'),
        memoria('m2', 'infantil', 'A figueira', 'Do quintal subia à figueira para ver o rio.'),
        memoria('m3', 'adulto', 'O quintal novo', 'Plantei um quintal na casa nova.'),
      ]),
      'quintal',
    );
    const prateleiras = [...area.querySelectorAll('.prateleira-vida')];
    expect(prateleiras.map((p) => p.dataset.etapa)).toEqual(['infantil', 'adulto']);
    expect(area.querySelectorAll('.capa-memoria')).toHaveLength(3);
    expect(area.textContent).toContain('3 memórias encontradas');
  });

  it('marca no trecho a palavra procurada', () => {
    const area = buscar(
      repositorio([
        memoria('m1', 'infantil', 'O quintal', 'Brincávamos no quintal até anoitecer.'),
      ]),
      'quintal',
    );
    const marca = area.querySelector('.resultado-trecho mark');
    expect(marca).not.toBeNull();
    expect(marca.textContent).toBe('quintal');
  });

  it('mostra o início da narrativa quando o acerto está no título', () => {
    const area = buscar(
      repositorio([memoria('m1', 'infantil', 'O quintal', 'Uma história sem a palavra.')]),
      'quintal',
    );
    expect(area.querySelector('.resultado-trecho mark')).toBeNull();
    expect(area.textContent).toContain('Uma história sem a palavra.');
  });

  it('sem procura mostra todas as memórias, também em estantes', () => {
    const area = buscar(
      repositorio([
        memoria('m1', 'juventude', 'A primeira casa', 'Mudámos em setembro.'),
        memoria('m2', 'maturidade', 'A horta', 'Rego ao fim da tarde.'),
      ]),
    );
    expect(area.textContent).toContain('Todas as memórias (2)');
    expect(area.querySelectorAll('.capa-memoria')).toHaveLength(2);
  });

  it('diz quando a procura não encontra nada', () => {
    const area = buscar(repositorio([memoria('m1', 'infantil', 'O quintal', 'Texto.')]), 'zebra');
    expect(area.textContent).toContain('0 memórias encontradas');
    expect(area.textContent).toContain('Experimenta uma palavra só');
    expect(area.querySelectorAll('.capa-memoria')).toHaveLength(0);
  });

  it('convida a contar a primeira quando o livro está vazio', () => {
    const area = buscar(repositorio([]), '');
    expect(area.textContent).toContain('Ainda não há memórias para procurar.');
  });
});
