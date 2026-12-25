import { describe, it, expect } from 'vitest';
import { lerMapa } from '../../src/core/leitura.js';
import { QUESTIONS, STAGES } from '../../src/core/constants.js';

const memoria = (over = {}) => ({
  id: 'm1',
  stage: 'infantil',
  title: 'O poço',
  narrative: 'A minha mãe proibiu-nos de chegar ao poço.',
  emotions: [],
  date: '2026-12-01T00:00:00.000Z',
  ...over,
});

const textos = (leitura) => leitura.observacoes.map((o) => o.texto).join(' | ');

describe('leitura do mapa', () => {
  it('com o acervo vazio convida a começar pela etapa da idade atual', () => {
    const leitura = lerMapa([], { birthDate: '1950-03-02', now: new Date('2026-12-25T10:00:00Z') });
    expect(leitura.observacoes).toHaveLength(1);
    expect(leitura.observacoes[0].texto).toContain('Ainda não há memórias');
    // 76 anos → maturidade.
    expect(leitura.convites[0].etapa).toBe('maturidade');
    expect(leitura.convites[0].texto).toBe(QUESTIONS.maturidade[0]);
  });

  it('diz as etapas sem memórias e a etapa mais contada', () => {
    const memories = [
      memoria({ id: 'a', emotions: ['alegria'] }),
      memoria({ id: 'b', emotions: ['medo'] }),
      memoria({ id: 'c', emotions: ['medo'] }),
      memoria({ id: 'd', stage: 'adulto', emotions: ['amor'] }),
    ];
    const leitura = lerMapa(memories);
    const texto = textos(leitura);
    expect(texto).toContain('Ainda não há memórias de adolescência, juventude e maturidade');
    expect(texto).toContain('Infância é a etapa mais contada, com 3 memórias');
  });

  it('mostra a emoção que mais regressa e onde aparece', () => {
    const memories = [
      memoria({ id: 'a', emotions: ['medo'] }),
      memoria({ id: 'b', emotions: ['medo'] }),
      memoria({ id: 'c', emotions: ['medo'] }),
      memoria({ id: 'd', stage: 'adulto', emotions: ['alegria'] }),
    ];
    const leitura = lerMapa(memories);
    expect(textos(leitura)).toContain(
      'Medo é a emoção que mais regressa: 3 memórias, 3 delas na infância',
    );
  });

  it('aponta as memórias sem emoções e sem data, sem as julgar', () => {
    const memories = [
      memoria({
        id: 'a',
        emotions: ['alegria'],
        happenedAt: '1962-01-01',
        happenedPrecision: 'ano',
      }),
      memoria({ id: 'b' }),
      memoria({ id: 'c' }),
    ];
    const leitura = lerMapa(memories);
    const texto = textos(leitura);
    expect(texto).toContain('2 memórias estão sem emoções marcadas');
    expect(texto).toContain('2 memórias ainda não dizem quando aconteceu');
    // Nunca usa vocabulário clínico.
    expect(texto).not.toMatch(/trauma|depress|diagnóstic|distúrbio/i);
  });

  it('não inventa observações quando está tudo preenchido', () => {
    const distintas = ['alegria', 'medo', 'amor', 'saudade', 'orgulho'];
    const memories = STAGES.map((s, i) =>
      memoria({
        id: `m${i}`,
        stage: s.id,
        emotions: [distintas[i]],
        happenedAt: '1970-01-01',
        happenedPrecision: 'ano',
      }),
    );
    const leitura = lerMapa(memories);
    // Uma memória por etapa e uma emoção distinta em cada: o que sobra é o tom
    // geral, porque o medo pesa mais do que a alegria — não se inventa o resto.
    expect(leitura.observacoes.map((o) => o.id)).toEqual(['tom']);
  });

  it('propõe três perguntas, das etapas com menos memórias para as com mais', () => {
    const memories = [
      memoria({ id: 'a', emotions: ['alegria'] }),
      memoria({ id: 'b', emotions: ['medo'] }),
      memoria({ id: 'c', stage: 'adulto', emotions: ['amor'] }),
    ];
    const leitura = lerMapa(memories);
    expect(leitura.convites).toHaveLength(3);
    const nomes = leitura.convites.map((c) => c.etapa);
    // Adolescência (0), juventude (0) e maturidade (0) antes de adulto (1).
    expect(nomes).toEqual(['adolescente', 'juventude', 'maturidade']);
    leitura.convites.forEach((c) => {
      expect(c.texto).toBe(QUESTIONS[c.etapa][0]);
      expect(c.nome).toBe(STAGES.find((s) => s.id === c.etapa).name);
    });
  });
});
