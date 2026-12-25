// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../src/ui/feedback.js', () => ({
  toast: vi.fn(),
  confirmAction: vi.fn(async () => true),
  dialog: vi.fn(async () => null),
}));

import { render } from '../../src/features/mapa.js';
import { QUESTIONS } from '../../src/core/constants.js';

const memoria = (over = {}) => ({
  id: 'm1',
  stage: 'infantil',
  title: 'O poço',
  narrative: 'A minha mãe proibiu-nos de chegar ao poço.',
  emotions: ['medo'],
  date: '2026-12-01T00:00:00.000Z',
  happenedAt: '1962-01-01',
  happenedPrecision: 'ano',
  ...over,
});

function contexto(memories) {
  return {
    repo: {
      all: () => [...memories],
      profile: () => ({ fullName: 'Ana Silva', birthDate: '1940-05-10' }),
      subscribe: () => () => {},
    },
    sync: { api: () => null },
    onLeave: () => {},
  };
}

describe('mapa emocional: a leitura em palavras', () => {
  it('mostra as observações e as perguntas por onde continuar', () => {
    const node = render(
      contexto([
        memoria({ id: 'a', emotions: ['medo'] }),
        memoria({ id: 'b', emotions: ['medo'] }),
        memoria({ id: 'c', stage: 'adulto', emotions: ['alegria'] }),
      ]),
    );
    document.body.append(node);

    const leitura = node.querySelector('.leitura');
    expect(leitura).toBeTruthy();
    expect(leitura.querySelector('h2').textContent).toBe('O que o mapa mostra');
    // O aviso de honestidade está à vista, junto das observações.
    expect(leitura.querySelector('.honesty').textContent).toContain('não é um diagnóstico');

    const observacoes = [...leitura.querySelectorAll('[data-leitura]')].map((n) =>
      n.getAttribute('data-leitura'),
    );
    expect(observacoes).toContain('silencios');
    expect(observacoes).toContain('emocao');

    const convites = [...leitura.querySelectorAll('.leitura-convites li')];
    expect(convites).toHaveLength(3);
    // A primeira pergunta é de uma etapa sem memórias (adolescência).
    expect(convites[0].textContent).toContain(QUESTIONS.adolescente[0]);
    expect(convites[0].querySelector('a').getAttribute('href')).toContain('etapa=adolescente');
    node.remove();
  });

  it('sem emoções marcadas continua a haver leitura, com o aviso do gráfico', () => {
    const node = render(
      contexto([
        memoria({ id: 'a', emotions: [] }),
        memoria({ id: 'b', emotions: [], happenedAt: '' }),
      ]),
    );
    document.body.append(node);

    expect(node.querySelector('p.warning').textContent).toContain('Ainda não marcaste nenhuma');
    expect(node.querySelector('.leitura')).toBeTruthy();
    expect(node.querySelector('.bio')).toBeNull();
    const observacoes = [...node.querySelectorAll('[data-leitura]')].map((n) =>
      n.getAttribute('data-leitura'),
    );
    expect(observacoes).toContain('sem-emocoes');
    expect(observacoes).toContain('sem-data');
    node.remove();
  });

  it('sem memórias convida a contar a primeira', () => {
    const node = render(contexto([]));
    document.body.append(node);
    expect(node.querySelector('.leitura')).toBeNull();
    expect(node.querySelector('.empty').textContent).toContain('mapa desenha-se');
    node.remove();
  });
});
