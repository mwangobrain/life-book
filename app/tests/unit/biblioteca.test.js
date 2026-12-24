import { describe, it, expect } from 'vitest';
import {
  MAX_PALAVRAS,
  capitulosParaPaginas,
  contarMaterial,
  contarPalavras,
  dentroDoLimite,
  livroEmHtml,
  materialDoAcervo,
  nomeDeFicheiro,
} from '../../src/core/biblioteca.js';

const repo = (store) => ({ all: (nome) => [...(store[nome] || [])] });

const ACERVO = {
  memories: [
    {
      id: 'm1',
      title: 'O poço do quintal',
      stage: 'infantil',
      date: '1954-06-01T00:00:00.000Z',
      narrative: 'A minha mãe proibiu-nos de chegar ao poço.',
      people: 'Irmão Zé',
      place: 'Chaves',
      emotions: [],
    },
    {
      id: 'm2',
      title: 'O primeiro artigo',
      stage: 'adulto',
      date: '1990-01-01T00:00:00.000Z',
      narrative: 'Publiquei sobre as ruas da cidade.',
      people: '',
      place: 'Luanda',
      emotions: [],
    },
    { id: 'm3', title: '', narrative: '', stage: 'adulto', people: '', place: '' },
  ],
  people: [{ name: 'Avô Chico', relation: 'avô', notes: 'Foi ferreiro toda a vida.' }],
  bens: [{ label: 'Relógio do avô', category: 'heranca', description: 'Um relógio de bolso.' }],
  vidaFindings: [
    {
      titulo: 'Entrevista ao jornal',
      fonte: 'Jornal de Chaves',
      resumo: 'Falou do ofício.',
      url: 'https://jornal.ao/1',
      veredicto: 'verdadeiro',
    },
    {
      titulo: 'Homónimo',
      fonte: 'Blog',
      resumo: 'Outra pessoa.',
      url: 'https://blog.ao/2',
      veredicto: 'falso',
    },
  ],
};

describe('Biblioteca: contas do livro', () => {
  it('converte páginas em capítulos com os mesmos limites do servidor', () => {
    expect(capitulosParaPaginas(10)).toBe(2);
    expect(capitulosParaPaginas(40)).toBe(7);
    expect(capitulosParaPaginas(400)).toBe(25);
    expect(capitulosParaPaginas(4)).toBe(2);
    expect(capitulosParaPaginas('60')).toBe(10);
  });

  it('conta palavras e recusa acima do limite de 2500', () => {
    expect(contarPalavras('  uma  duas\ntrês ')).toBe(3);
    expect(contarPalavras('')).toBe(0);
    expect(dentroDoLimite(Array.from({ length: MAX_PALAVRAS }, () => 'palavra').join(' '))).toBe(
      true,
    );
    expect(
      dentroDoLimite(Array.from({ length: MAX_PALAVRAS + 1 }, () => 'palavra').join(' ')),
    ).toBe(false);
  });
});

describe('Biblioteca: material do acervo', () => {
  it('leva só as fontes escolhidas, com os campos que o servidor entende', () => {
    const material = materialDoAcervo(repo(ACERVO), { fontes: ['memorias', 'pessoas'] });
    expect(material.memorias).toHaveLength(2);
    expect(material.memorias[0]).toMatchObject({
      titulo: 'O poço do quintal',
      etapa: 'infantil',
      lugar: 'Chaves',
      pessoas: 'Irmão Zé',
    });
    expect(material.pessoas[0]).toEqual({
      nome: 'Avô Chico',
      relacao: 'avô',
      notas: 'Foi ferreiro toda a vida.',
    });
    expect(material.bens).toEqual([]);
    expect(material.vida).toEqual([]);
  });

  it('filtra as memórias pela etapa escolhida no assistente', () => {
    const material = materialDoAcervo(repo(ACERVO), {
      fontes: ['memorias'],
      etapas: ['infantil'],
    });
    expect(material.memorias.map((m) => m.titulo)).toEqual(['O poço do quintal']);
  });

  it('não leva achados marcados como falsos nem registos vazios', () => {
    const material = materialDoAcervo(repo(ACERVO), { fontes: ['vida', 'bens', 'memorias'] });
    expect(material.vida.map((v) => v.titulo)).toEqual(['Entrevista ao jornal']);
    expect(material.bens[0].etiqueta).toBe('Relógio do avô');
    expect(material.memorias).toHaveLength(2);
    expect(contarMaterial(material)).toEqual({ memorias: 2, pessoas: 0, bens: 1, vida: 1 });
  });
});

describe('Biblioteca: exportação', () => {
  const livro = {
    titulo: 'Para os netos',
    categoriaNome: 'Memórias para os netos',
    publico: 'Netos e bisnetos',
  };

  it('gera um ficheiro HTML autónomo com capa, índice e capítulos', () => {
    const html = livroEmHtml({
      livro,
      autor: 'Ana Silva',
      capitulos: [
        {
          numero: 1,
          titulo: 'A casa do quintal',
          texto: 'Primeiro parágrafo.\nSegundo parágrafo.',
        },
        { numero: 2, titulo: 'Vazio', texto: '' },
      ],
    });
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('<title>Para os netos</title>');
    expect(html).toContain('Ana Silva');
    expect(html).toContain('A casa do quintal');
    // O índice numera com <ol>: o número não se repete dentro do item.
    expect(html).toContain('<li>A casa do quintal</li>');
    expect(html).toContain('<p>Segundo parágrafo.</p>');
    expect(html).not.toContain('2. Vazio');
    expect(html).toContain('@page');
  });

  it('escapa o texto do autor em vez de o deixar correr como HTML', () => {
    const html = livroEmHtml({
      livro: { ...livro, titulo: '<script>alert(1)</script>' },
      capitulos: [{ numero: 1, titulo: 'Casa & quintal', texto: '<img onerror="x">' }],
    });
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('Casa &amp; quintal');
    expect(html).toContain('&lt;img onerror=&quot;x&quot;&gt;');
  });

  it('dá um nome de ficheiro legível, sem acentos', () => {
    expect(nomeDeFicheiro('Memórias para os netos')).toBe('Memorias para os netos.html');
    expect(nomeDeFicheiro('')).toBe('livro.html');
  });
});
