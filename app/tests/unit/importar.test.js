// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import {
  explicarErroDeImportacao,
  pedacosDeTexto,
  quandoDoRascunho,
  rascunhosDePropostas,
} from '../../src/features/importar.js';
import { ApiError, NetworkError } from '../../src/services/api.js';
import { cleanRecord } from '../../src/core/schema.js';

describe('pedaços do texto', () => {
  it('não parte um texto curto', () => {
    expect(pedacosDeTexto('uma memória curta')).toEqual(['uma memória curta']);
    expect(pedacosDeTexto('   ')).toEqual([]);
  });

  it('corta pelos parágrafos e nunca deixa um pedaço acima do limite', () => {
    const paragrafos = Array.from({ length: 12 }, (_, i) => `Parágrafo ${i} `.repeat(40));
    const pedacos = pedacosDeTexto(paragrafos.join('\n\n'), 1000);
    expect(pedacos.length).toBeGreaterThan(1);
    for (const pedaco of pedacos) expect(pedaco.length).toBeLessThanOrEqual(1000);
    expect(pedacos.join('\n\n')).toContain('Parágrafo 11');
  });

  it('parte um parágrafo gigante em fatias do tamanho certo', () => {
    const pedacos = pedacosDeTexto('x'.repeat(2500), 1000);
    expect(pedacos).toHaveLength(3);
    expect(pedacos[0]).toHaveLength(1000);
  });
});

describe('rascunhos vindos do servidor', () => {
  const proposta = {
    titulo: 'A casa de adobe',
    etapa: 'infantil',
    narrativa: 'Era uma casa de adobe com um poço ao fundo.',
    pessoas: 'Mãe, Avó',
    lugar: 'Chaves',
    bens: 'poço',
    emocoes: ['saudade', 'inexistente'],
    ano: '1958',
    mes: '06',
    dia: '',
    nota: 'Falta o dia.',
  };

  it('ficam com data parcial e emoções válidas', () => {
    const [rascunho] = rascunhosDePropostas([proposta], { origem: 'caderno.docx' });
    expect(rascunho.quando).toBe('1958-06-01');
    expect(rascunho.precisao).toBe('mes');
    expect(rascunho.emocoes).toEqual(['saudade']);
    expect(rascunho.origem).toBe('caderno.docx');
    expect(rascunho.id).toMatch(/^rasc_/);
    // O registo tem de passar a validação do que é guardado no perfil.
    expect(() => cleanRecord('rascunhos', rascunho)).not.toThrow();
  });

  it('sem ano não inventa data e cai numa etapa conhecida', () => {
    const [rascunho] = rascunhosDePropostas([{ ...proposta, ano: '', etapa: 'inventada' }]);
    expect(rascunho.quando).toBe('');
    expect(rascunho.etapa).toBe('adulto');
    expect(quandoDoRascunho(rascunho)).toBe('sem data');
  });

  it('escreve a data como se sabe', () => {
    expect(quandoDoRascunho({ quando: '1958-01-01', precisao: 'ano' })).toBe('1958');
    expect(quandoDoRascunho({ quando: '1958-06-01', precisao: 'mes' })).toBe('06/1958');
    expect(quandoDoRascunho({ quando: '1958-06-12', precisao: 'dia' })).toBe('12/06/1958');
  });
});

describe('explicarErroDeImportacao', () => {
  it('traduz o que o servidor pode devolver', () => {
    expect(explicarErroDeImportacao(new ApiError(503, 'import_unavailable', 'x'))).toMatch(
      /ainda não está configurada/,
    );
    expect(explicarErroDeImportacao(new ApiError(413, 'payload_too_large', 'x'))).toMatch(/12 MB/);
    expect(explicarErroDeImportacao(new ApiError(422, 'voice_empty', 'x'))).toMatch(/fala/);
    expect(
      explicarErroDeImportacao(
        new ApiError(422, 'validation_error', 'x', { fields: { texto: 'curto' } }),
      ),
    ).toMatch(/curto para dividir/);
    expect(explicarErroDeImportacao(new ApiError(402, 'plan_limit', 'Chegaste ao limite.'))).toBe(
      'Chegaste ao limite.',
    );
    expect(explicarErroDeImportacao(new NetworkError())).toMatch(/falar com o servidor/);
  });
});
