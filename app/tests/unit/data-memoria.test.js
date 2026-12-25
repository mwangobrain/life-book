import { describe, it, expect } from 'vitest';
import { partialDay, formatPartial, MONTHS } from '../../src/core/dates.js';
import { createMemory, quandoAconteceu, ordemDaMemoria } from '../../src/core/memories.js';
import { cleanSnapshot } from '../../src/core/schema.js';

const base = (over = {}) => ({
  title: 'O poço do quintal',
  narrative: 'A minha mãe proibiu-nos de chegar ao poço.',
  stage: 'infantil',
  ...over,
});

describe('data em que a memória aconteceu', () => {
  it('basta o ano; mês e dia ficam por saber', () => {
    expect(partialDay({ year: '1962', month: '', day: '' })).toEqual({
      day: '1962-01-01',
      precision: 'ano',
    });
    expect(partialDay({ year: 1962, month: '3' })).toEqual({ day: '1962-03-01', precision: 'mes' });
    expect(partialDay({ year: 1962, month: 3, day: 5 })).toEqual({
      day: '1962-03-05',
      precision: 'dia',
    });
  });

  it('recusa o que não existe ou não é uma data', () => {
    expect(partialDay({ year: '', month: '3' })).toBeNull();
    expect(partialDay({ year: 1962, month: 13 })).toBeNull();
    expect(partialDay({ year: 1962, month: 2, day: 30 })).toBeNull();
    expect(partialDay({ year: 1800 })).toBeNull();
    expect(partialDay({ year: 'mil novecentos' })).toBeNull();
  });

  it('escreve a data só com o que se sabe', () => {
    expect(formatPartial('1962-01-01', 'ano')).toBe('1962');
    expect(formatPartial('1962-03-01', 'mes')).toBe('março de 1962');
    expect(formatPartial('1962-03-05', 'dia')).toBe('5 de março de 1962');
    expect(MONTHS[2]).toBe('março');
    expect(formatPartial('', 'dia')).toBe('');
  });

  it('guarda a data na memória e marca a estimativa', () => {
    const anual = createMemory(base({ happenedAt: '1962-01-01', happenedPrecision: 'ano' }));
    expect(anual.happenedAt).toBe('1962-01-01');
    expect(anual.happenedPrecision).toBe('ano');
    // Sem dia não há data exata: a marca é sempre verdadeira.
    expect(anual.happenedEstimated).toBe(true);

    const exata = createMemory(
      base({ happenedAt: '1962-03-05', happenedPrecision: 'dia', happenedEstimated: false }),
    );
    expect(exata.happenedEstimated).toBe(false);

    const estimada = createMemory(
      base({ happenedAt: '1962-03-05', happenedPrecision: 'dia', happenedEstimated: true }),
    );
    expect(estimada.happenedEstimated).toBe(true);
  });

  it('sem data não inventa campos e uma data inválida é recusada', () => {
    const semData = createMemory(base());
    expect(semData.happenedAt).toBeUndefined();
    expect(quandoAconteceu(semData)).toBe('');
    expect(() => createMemory(base({ happenedAt: '1962-02-30' }))).toThrow(/não é válida/);
  });

  it('mostra a data como quem conta, com a marca de aproximada', () => {
    expect(
      quandoAconteceu({
        happenedAt: '1962-01-01',
        happenedPrecision: 'ano',
        happenedEstimated: true,
      }),
    ).toBe('1962 · data aproximada');
    expect(
      quandoAconteceu({
        happenedAt: '1962-03-01',
        happenedPrecision: 'mes',
        happenedEstimated: true,
      }),
    ).toBe('março de 1962 · data aproximada');
    expect(
      quandoAconteceu({
        happenedAt: '1962-03-05',
        happenedPrecision: 'dia',
        happenedEstimated: false,
      }),
    ).toBe('5 de março de 1962');
    expect(
      quandoAconteceu({
        happenedAt: '1962-03-05',
        happenedPrecision: 'dia',
        happenedEstimated: true,
      }),
    ).toBe('5 de março de 1962 · data aproximada');
  });

  it('ordena pelo acontecimento e, sem ele, pela escrita', () => {
    expect(ordemDaMemoria({ happenedAt: '1962-03-05', date: '2026-01-01' })).toBe('1962-03-05');
    expect(ordemDaMemoria({ date: '2026-01-01' })).toBe('2026-01-01');
  });

  it('a cópia e a sincronização não perdem a data nova', () => {
    const memory = createMemory(
      base({
        happenedAt: '1962-03-05',
        happenedPrecision: 'dia',
        happenedEstimated: true,
        id: 'm1',
      }),
    );
    const snapshot = cleanSnapshot({
      schemaVersion: 2,
      memories: [{ ...memory, updatedAt: '2026-12-25T10:00:00.000Z' }],
    });
    const guardada = snapshot.memories[0];
    expect(guardada.happenedAt).toBe('1962-03-05');
    expect(guardada.happenedPrecision).toBe('dia');
    expect(guardada.happenedEstimated).toBe(true);

    // Um registo antigo, sem os campos, continua a passar.
    const antiga = cleanSnapshot({
      schemaVersion: 2,
      memories: [
        {
          id: 'm2',
          stage: 'infantil',
          title: 'Sem data',
          narrative: 'Texto.',
          date: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-12-25T10:00:00.000Z',
        },
      ],
    }).memories[0];
    expect(antiga.happenedAt).toBe('');
    expect(antiga.happenedEstimated).toBe(false);
  });
});
