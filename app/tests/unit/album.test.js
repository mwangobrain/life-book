import { describe, it, expect } from 'vitest';
import {
  LIMITE_FICHEIRO_MB,
  MAX_FOTOS_CAPITULO,
  albumVazio,
  atribuirFoto,
  avisoDeTamanho,
  bytesDoHtml,
  escolherFotos,
  fotosDoAcervo,
  fotosDoCapitulo,
  legendaDaFoto,
  legendaEmUso,
  legendaSugerida,
  lerAlbum,
  livroEmHtml,
  megabytes,
} from '../../src/core/biblioteca.js';

const MEMORIAS = [
  {
    id: 'm1',
    title: 'O poço do quintal',
    stage: 'infantil',
    date: '1954-06-01T00:00:00.000Z',
    place: 'Chaves',
    narrative: 'A minha mãe proibiu-nos de chegar ao poço.',
    imageId: 'img1',
  },
  {
    id: 'm2',
    title: 'O primeiro artigo',
    stage: 'adulto',
    date: '1990-01-01T00:00:00.000Z',
    place: '',
    narrative: 'Publiquei sobre as ruas da cidade.',
    imageId: 'img2',
  },
  { id: 'm3', title: 'Sem fotografia', date: '', place: 'Luanda', narrative: 'Sem imagem.' },
];

const FOTO = (imageId, over = {}) => ({
  imageId,
  memoriaId: 'm1',
  titulo: 'O poço do quintal',
  data: '1954-06-01T00:00:00.000Z',
  lugar: 'Chaves',
  legenda: '1 de junho de 1954 — Chaves',
  personalizada: false,
  capitulo: null,
  ...over,
});

describe('Álbum ilustrado: fotografias do acervo', () => {
  it('oferece só as memórias com imagem e sugere a data e o lugar como legenda', () => {
    const fotos = fotosDoAcervo(MEMORIAS);
    expect(fotos.map((f) => f.imageId)).toEqual(['img1', 'img2']);
    expect(fotos[0]).toMatchObject({
      memoriaId: 'm1',
      titulo: 'O poço do quintal',
      legenda: '1 de junho de 1954 — Chaves',
      personalizada: false,
      capitulo: null,
    });
    expect(fotos[1].legenda).toBe('1 de janeiro de 1990');
    expect(fotosDoAcervo([])).toEqual([]);
  });

  it('cai para o lugar e depois para o título quando a memória não tem data', () => {
    expect(legendaSugerida({ place: 'Luanda' })).toBe('Luanda');
    expect(legendaSugerida({ title: 'A casa' })).toBe('A casa');
    expect(legendaSugerida({})).toBe('');
  });

  it('lê o álbum guardado sem confiar no que lá está', () => {
    expect(lerAlbum(null)).toEqual({ fotos: [] });
    const album = lerAlbum({
      fotos: [
        FOTO('img1', { capitulo: '2' }),
        FOTO('img1', { capitulo: 3 }),
        { imageId: '' },
        null,
        FOTO('img2', { capitulo: -1 }),
      ],
    });
    expect(album.fotos).toHaveLength(2);
    expect(album.fotos[0].capitulo).toBe(2);
    expect(album.fotos[1].capitulo).toBeNull();
  });
});

describe('Álbum ilustrado: atribuição a capítulos', () => {
  const base = { fotos: [FOTO('img1'), FOTO('img2'), FOTO('img3'), FOTO('img4')] };

  it('atribui, muda de capítulo e tira do capítulo', () => {
    let album = atribuirFoto(base, 'img1', 1);
    expect(fotosDoCapitulo(album, 1).map((f) => f.imageId)).toEqual(['img1']);
    album = atribuirFoto(album, 'img1', 2);
    expect(fotosDoCapitulo(album, 1)).toHaveLength(0);
    expect(fotosDoCapitulo(album, 2).map((f) => f.imageId)).toEqual(['img1']);
    album = atribuirFoto(album, 'img1', null);
    expect(fotosDoCapitulo(album, 2)).toHaveLength(0);
    // O álbum de origem não muda.
    expect(base.fotos[0].capitulo).toBeNull();
  });

  it('não deixa passar mais de três fotografias por capítulo', () => {
    let album = base;
    ['img1', 'img2', 'img3'].forEach((id) => {
      album = atribuirFoto(album, id, 1);
    });
    expect(fotosDoCapitulo(album, 1)).toHaveLength(MAX_FOTOS_CAPITULO);
    expect(() => atribuirFoto(album, 'img4', 1)).toThrow(/já tem 3 fotografias/);
    // Mudar uma das que já lá estão continua a ser possível.
    expect(() => atribuirFoto(album, 'img2', 1)).not.toThrow();
    // Outro capítulo continua livre.
    expect(() => atribuirFoto(album, 'img4', 2)).not.toThrow();
  });

  it('recusa uma fotografia que não está no álbum e um capítulo inválido', () => {
    expect(() => atribuirFoto(base, 'img9', 1)).toThrow(/não está no álbum/);
    expect(() => atribuirFoto(base, 'img1', 'zero')).toThrow(/capítulo/);
    expect(() => atribuirFoto(base, 'img1', 1.5)).toThrow(/capítulo/);
  });

  it('escolher fotografias mantém legendas e capítulos das que já estavam', () => {
    const antes = lerAlbum({
      fotos: [FOTO('img1', { capitulo: 2, personalizada: true, legenda: 'O nosso poço' })],
    });
    const disponiveis = fotosDoAcervo(MEMORIAS);
    const album = escolherFotos(antes, disponiveis, ['img1', 'img2']);
    expect(album.fotos.map((f) => f.imageId)).toEqual(['img1', 'img2']);
    expect(album.fotos[0]).toMatchObject({
      capitulo: 2,
      legenda: 'O nosso poço',
      personalizada: true,
    });
    expect(album.fotos[1].capitulo).toBeNull();
    // Sair da escolha tira a fotografia do álbum.
    expect(escolherFotos(album, disponiveis, ['img2']).fotos.map((f) => f.imageId)).toEqual([
      'img2',
    ]);
    expect(escolherFotos(albumVazio(), disponiveis, []).fotos).toEqual([]);
  });
});

describe('Álbum ilustrado: legendas', () => {
  it('a legenda do autor ganha; sem ela segue a memória', () => {
    const foto = FOTO('img1');
    expect(legendaEmUso(foto, MEMORIAS)).toBe('1 de junho de 1954 — Chaves');
    const comLegenda = legendaDaFoto({ fotos: [foto] }, 'img1', '  O poço da avó  ');
    expect(comLegenda.fotos[0]).toMatchObject({ legenda: 'O poço da avó', personalizada: true });
    expect(legendaEmUso(comLegenda.fotos[0], MEMORIAS)).toBe('O poço da avó');
    // Memória apagada: fica a última legenda conhecida.
    expect(legendaEmUso(foto, [])).toBe('1 de junho de 1954 — Chaves');
    expect(() => legendaDaFoto({ fotos: [] }, 'img1', 'x')).toThrow(/não está no álbum/);
  });
});

describe('Álbum ilustrado: exportação', () => {
  const livro = {
    titulo: 'O nosso álbum',
    categoriaNome: 'Álbum ilustrado',
    publico: 'Crianças da família',
  };

  it('embute as fotografias como data URL com a legenda', () => {
    const html = livroEmHtml({
      livro,
      capitulos: [
        {
          numero: 1,
          titulo: 'A casa',
          texto: 'A casa tinha um quintal.',
          fotos: [{ src: 'data:image/jpeg;base64,AAAA', legenda: 'Chaves, 1954' }],
        },
      ],
    });
    expect(html).toContain('<figure class="plate">');
    expect(html).toContain('src="data:image/jpeg;base64,AAAA"');
    expect(html).toContain('<figcaption>Chaves, 1954</figcaption>');
    expect(html).toContain('A casa tinha um quintal.');
    expect(html).toContain('.plate img');
  });

  it('um capítulo sem imagem exporta só a narrativa', () => {
    const html = livroEmHtml({
      livro,
      capitulos: [{ numero: 1, titulo: 'A casa', texto: 'Sem fotografia.' }],
    });
    expect(html).toContain('Sem fotografia.');
    expect(html).not.toContain('<figure');
  });

  it('uma fotografia sem data URL não deixa imagem partida', () => {
    const html = livroEmHtml({
      livro,
      capitulos: [
        { numero: 1, titulo: 'A casa', texto: 'Texto.', fotos: [{ legenda: 'sem ficheiro' }] },
      ],
    });
    expect(html).not.toContain('<img');
    expect(html).not.toContain('sem ficheiro');
  });

  it('escapa a legenda em vez de a deixar correr como HTML', () => {
    const html = livroEmHtml({
      livro,
      capitulos: [
        {
          numero: 1,
          titulo: 'A casa',
          texto: 'Texto.',
          fotos: [{ src: 'data:image/jpeg;base64,AAAA', legenda: '<b>avó</b> & avô' }],
        },
      ],
    });
    expect(html).toContain('&lt;b&gt;avó&lt;/b&gt; &amp; avô');
    expect(html).not.toContain('<b>avó</b>');
  });

  it('avisa quando o ficheiro passa dos 15 MB', () => {
    expect(bytesDoHtml('abc')).toBe(3);
    expect(megabytes(2.4 * 1024 * 1024)).toBe('2,4 MB');
    expect(avisoDeTamanho(bytesDoHtml('livro pequeno'))).toBe('');
    const grande = 'a'.repeat(LIMITE_FICHEIRO_MB * 1024 * 1024 + 1);
    expect(avisoDeTamanho(bytesDoHtml(grande))).toContain('MB');
    expect(avisoDeTamanho(NaN)).toBe('');
  });
});
