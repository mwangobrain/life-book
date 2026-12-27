import { describe, it, expect } from 'vitest';
import {
  buildEpub,
  buildPdf,
  dimensoesJpeg,
  larguraDeTexto,
  livroParaExportar,
  nomeDeExportacao,
  paraWinAnsi,
  quebrarLinhas,
  zipStore,
} from '../../src/core/export-book.js';

/** JPEG mínimo (1×1) para provar que a imagem entra no PDF e no ePub. */
const JPEG_1X1 = Uint8Array.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
  0x00, 0x01, 0x00, 0x00, 0xff, 0xdb, 0x00, 0x43, 0x00, 0x08, 0x06, 0x06, 0x07, 0x06, 0x05, 0x08,
  0x07, 0x07, 0x07, 0x09, 0x09, 0x08, 0x0a, 0x0c, 0x14, 0x0d, 0x0c, 0x0b, 0x0b, 0x0c, 0x19, 0x12,
  0x13, 0x0f, 0x14, 0x1d, 0x1a, 0x1f, 0x1e, 0x1d, 0x1a, 0x1c, 0x1c, 0x20, 0x24, 0x2e, 0x27, 0x20,
  0x22, 0x2c, 0x23, 0x1c, 0x1c, 0x28, 0x37, 0x29, 0x2c, 0x30, 0x31, 0x34, 0x34, 0x34, 0x1f, 0x27,
  0x39, 0x3d, 0x38, 0x32, 0x3c, 0x2e, 0x33, 0x34, 0x32, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01,
  0x00, 0x01, 0x01, 0x01, 0x11, 0x00, 0xff, 0xc4, 0x00, 0x1f, 0x00, 0x00, 0x01, 0x05, 0x01, 0x01,
  0x01, 0x01, 0x01, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x02, 0x03, 0x04,
  0x05, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x0b, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f,
  0x00, 0xd2, 0xcf, 0x20, 0xff, 0xd9,
]);
const DATA_URL = `data:image/jpeg;base64,${Buffer.from(JPEG_1X1).toString('base64')}`;

const LIVRO = {
  livro: { titulo: 'A minha vida', categoriaNome: 'Memórias para os netos', publico: 'Netos' },
  autor: 'Ana Sebastião',
  capitulos: [
    {
      numero: 1,
      titulo: 'A casa',
      texto: 'Era uma casa de adobe.\n\nHavia uma mangueira no quintal. Ação, coração, ãõ é ç.',
      fotos: [{ src: DATA_URL, legenda: 'O quintal em 1980' }],
    },
    { numero: 2, titulo: 'O pai', texto: 'Chegava sempre ao fim da tarde.', ficcao: true },
    { numero: 3, titulo: 'Vazio', texto: '   ' },
  ],
};

const texto = (bytes) => String.fromCharCode(...bytes);

describe('exportação do livro', () => {
  it('leva só os capítulos com texto e conta as fotografias que ficam de fora', () => {
    const conteudo = livroParaExportar(LIVRO);
    expect(conteudo.capitulos.map((c) => c.numero)).toEqual([1, 2]);
    expect(conteudo.capitulos[0].fotos).toHaveLength(1);
    expect(conteudo.autor).toBe('Ana Sebastião');
    const comPng = livroParaExportar({
      ...LIVRO,
      capitulos: [
        { numero: 1, titulo: 'X', texto: 'y', fotos: [{ src: 'data:image/png;base64,AA==' }] },
      ],
    });
    expect(comPng.fotosIgnoradas).toBe(1);
    expect(comPng.capitulos[0].fotos).toHaveLength(0);
  });

  it('escreve um PDF que começa e acaba como deve, com uma página por secção', () => {
    const pdf = texto(buildPdf(livroParaExportar(LIVRO)));
    expect(pdf.startsWith('%PDF-1.4')).toBe(true);
    expect(pdf.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(pdf).toMatch(/\/Type \/Catalog/);
    expect(pdf).toMatch(/\/Type \/Pages \/Count [1-9]/);
    expect(pdf).toMatch(/\/BaseFont \/Times-Roman/);
    expect(pdf).toMatch(/\/Filter \/DCTDecode/);
    expect(pdf).toMatch(/A casa/);
    // Acentos saem em octal, como manda o WinAnsi dentro de um literal PDF.
    expect(pdf).toContain('A\\347\\343o');
    expect(pdf).not.toMatch(/Ã£/);
    // O xref tem de apontar para objectos que existem.
    const xref = /startxref\s+(\d+)/.exec(pdf);
    expect(Number(xref[1])).toBeGreaterThan(0);
    expect(pdf.slice(Number(xref[1]), Number(xref[1]) + 4)).toBe('xref');
  });

  it('escreve um ePub válido: mimetype primeiro e sem compressão', () => {
    const epub = buildEpub(livroParaExportar(LIVRO));
    const bruto = texto(epub);
    const lido = new TextDecoder().decode(epub);
    expect(bruto).toContain('application/epub+zip');
    expect(bruto).toContain('META-INF/container.xml');
    expect(bruto).toContain('OEBPS/content.opf');
    expect(bruto).toContain('OEBPS/images/foto-1.jpg');
    expect(bruto).toContain('OEBPS/text/cap-2.xhtml');
    expect(lido).toContain('Personagens e diálogos são ficção');
    expect(lido).toContain('<dc:title>A minha vida</dc:title>');
    // O nome do primeiro ficheiro começa exactamente no byte 30 e chama-se mimetype.
    expect(bruto.slice(30, 38)).toBe('mimetype');
  });

  it('não parte o livro quando não há fotografias', () => {
    const semFotos = livroParaExportar({
      livro: { titulo: 'Sem fotos' },
      capitulos: [{ numero: 1, titulo: 'Um', texto: 'Texto.' }],
    });
    const pdf = texto(buildPdf(semFotos));
    expect(pdf).not.toMatch(/DCTDecode/);
    expect(pdf).toMatch(/Sem fotos/);
  });

  it('zipStore guarda cada ficheiro com o seu CRC e tamanho', () => {
    const zip = zipStore([
      { nome: 'a.txt', dados: Uint8Array.from(Buffer.from('olá', 'utf8')) },
      { nome: 'b.txt', dados: Uint8Array.from(Buffer.from('adeus', 'utf8')) },
    ]);
    const s = texto(zip);
    expect(s).toContain('a.txt');
    expect(s).toContain('b.txt');
    const dv = new DataView(zip.buffer);
    expect(dv.getUint32(0, true)).toBe(0x04034b50);
    expect(dv.getUint32(14, true)).toBe(0x42ca1dfe); // crc32 de «olá» em UTF-8
  });
});

describe('auxiliares da exportação', () => {
  it('paraWinAnsi mantém acentos e troca o que não existe', () => {
    expect(paraWinAnsi('ação')).toBe('ação');
    expect(paraWinAnsi('“casa”')).toBe('\u0093casa\u0094');
    expect(paraWinAnsi('emoji 😀')).toBe('emoji ?');
    expect(paraWinAnsi('linha\nnova')).toBe('linha nova');
  });

  it('quebrarLinhas respeita a largura', () => {
    const linhas = quebrarLinhas('Uma frase com várias palavras para partir em linhas.', 100, 11);
    expect(linhas.length).toBeGreaterThan(1);
    for (const linha of linhas) expect(larguraDeTexto(linha, 11)).toBeLessThanOrEqual(120);
  });

  it('dimensoesJpeg lê a largura e a altura', () => {
    expect(dimensoesJpeg(JPEG_1X1)).toEqual({ largura: 1, altura: 1, componentes: 1 });
    expect(dimensoesJpeg(Uint8Array.from([1, 2, 3]))).toBe(null);
  });

  it('nomeDeExportacao limpa o que os sistemas de ficheiros não aceitam', () => {
    expect(nomeDeExportacao('Livro: o "meu"/livro', 'pdf')).toBe('Livro o meu livro.pdf');
    expect(nomeDeExportacao('   ', 'epub')).toBe('O meu livro.epub');
  });
});
