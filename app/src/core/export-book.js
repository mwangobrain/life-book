/**
 * Exportação do livro em PDF e ePub (§22), feita no dispositivo: o texto não sai daqui.
 *
 * O PDF é escrito à mão — objectos, páginas e um fluxo de conteúdo por página — para
 * não arrastar uma biblioteca de meio megabyte para dentro de uma aplicação offline.
 * As fotografias entram quando são JPEG; o que não for JPEG fica de fora, com aviso.
 * O ePub é um zip sem compressão com XHTML por capítulo, como o standard pede.
 */

/** Margens do PDF, em pontos (A4: 595,28 × 841,89). */
const PAGE = { width: 595.28, height: 841.89, margin: 62, bottom: 74 };
const BODY = { size: 11, leading: 16.5 };
const HEAD = { size: 17, leading: 22 };
const TITLE = { size: 26, leading: 32 };

const textos = (valor) => String(valor == null ? '' : valor).trim();

/** Caracteres que o WinAnsi (cp1252) tem e o Unicode não põe no mesmo sítio. */
const ESPECIAIS = {
  '\u20AC': 0x80,
  '\u201A': 0x82,
  '\u0192': 0x83,
  '\u201E': 0x84,
  '\u2026': 0x85,
  '\u2020': 0x86,
  '\u2021': 0x87,
  '\u02C6': 0x88,
  '\u2030': 0x89,
  '\u0160': 0x8a,
  '\u2039': 0x8b,
  '\u0152': 0x8c,
  '\u017D': 0x8e,
  '\u2018': 0x91,
  '\u2019': 0x92,
  '\u201C': 0x93,
  '\u201D': 0x94,
  '\u2022': 0x95,
  '\u2013': 0x96,
  '\u2014': 0x97,
  '\u02DC': 0x98,
  '\u2122': 0x99,
  '\u0161': 0x9a,
  '\u203A': 0x9b,
  '\u0153': 0x9c,
  '\u017E': 0x9e,
  '\u0178': 0x9f,
};

/**
 * Texto → bytes WinAnsi, com o que não existe no conjunto trocado por «?».
 * @param {string} texto
 * @returns {string} uma string em que cada caractere é um byte (0–255)
 */
export function paraWinAnsi(texto) {
  let saida = '';
  for (const ch of String(texto ?? '')) {
    const codigo = ch.codePointAt(0);
    if (ESPECIAIS[ch] !== undefined) saida += String.fromCharCode(ESPECIAIS[ch]);
    else if (codigo === 0x0a || codigo === 0x0d) saida += ' ';
    else if (codigo <= 0xff) saida += ch;
    else if (ch === '\u2011' || ch === '\u2010') saida += '-';
    else if (codigo === 0x9c) saida += 'oe';
    else saida += '?';
  }
  return saida;
}

/** A string WinAnsi dentro de um literal PDF: `\`, `(` e `)` protegidos, o resto em octal. */
function literalPdf(texto) {
  let saida = '';
  for (let i = 0; i < texto.length; i += 1) {
    const c = texto.charCodeAt(i);
    const ch = texto[i];
    if (ch === '\\') saida += '\\\\';
    else if (ch === '(') saida += '\\(';
    else if (ch === ')') saida += '\\)';
    else if (c < 32 || c > 126) saida += `\\${c.toString(8).padStart(3, '0')}`;
    else saida += ch;
  }
  return saida;
}

/** Largura aproximada de um texto, em pontos. Sem tabela de métricas, chega para paginar. */
export function larguraDeTexto(texto, tamanho, negrito = false) {
  let total = 0;
  for (const ch of String(texto)) {
    if (" .,;:!|'’".includes(ch)) total += 0.27;
    else if ('ilIjtfr'.includes(ch)) total += 0.31;
    else if ('mwMW@'.includes(ch)) total += 0.86;
    else if ('()[]{}/\\-–—'.includes(ch)) total += 0.4;
    else if (ch === ch.toUpperCase() && ch !== ch.toLowerCase()) total += 0.68;
    else total += 0.52;
  }
  return total * tamanho * (negrito ? 1.03 : 1);
}

/** Parte um parágrafo em linhas que cabem na largura dada. */
export function quebrarLinhas(texto, largura, tamanho, negrito = false) {
  const palavras = String(texto || '')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  const linhas = [];
  let atual = '';
  for (const palavra of palavras) {
    const tentativa = atual ? `${atual} ${palavra}` : palavra;
    if (larguraDeTexto(tentativa, tamanho, negrito) <= largura || !atual) {
      atual = tentativa;
      continue;
    }
    linhas.push(atual);
    atual = palavra;
  }
  if (atual) linhas.push(atual);
  return linhas;
}

/** Dimensões de um JPEG a partir dos marcadores SOF. `null` quando não é JPEG. */
export function dimensoesJpeg(bytes) {
  if (!bytes || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) {
      i += 1;
      continue;
    }
    const marcador = bytes[i + 1];
    const comprimento = (bytes[i + 2] << 8) | bytes[i + 3];
    const eSof =
      (marcador >= 0xc0 && marcador <= 0xc3) ||
      (marcador >= 0xc5 && marcador <= 0xc7) ||
      (marcador >= 0xc9 && marcador <= 0xcb) ||
      (marcador >= 0xcd && marcador <= 0xcf);
    if (eSof) {
      const altura = (bytes[i + 5] << 8) | bytes[i + 6];
      const largura = (bytes[i + 7] << 8) | bytes[i + 8];
      const componentes = bytes[i + 9];
      if (!largura || !altura) return null;
      return { largura, altura, componentes };
    }
    if (comprimento < 2) return null;
    i += 2 + comprimento;
  }
  return null;
}

/** `data:image/jpeg;base64,…` → bytes, ou null. */
function bytesDaImagem(src) {
  const texto = String(src || '');
  const achado = /^data:image\/(jpeg|jpg);base64,([A-Za-z0-9+/=\s]+)$/i.exec(texto.trim());
  if (!achado) return null;
  const limpo = achado[2].replace(/\s+/g, '');
  const binario =
    typeof atob === 'function'
      ? atob(limpo)
      : globalThis.Buffer.from(limpo, 'base64').toString('binary');
  const bytes = new Uint8Array(binario.length);
  for (let i = 0; i < binario.length; i += 1) bytes[i] = binario.charCodeAt(i) & 0xff;
  return bytes;
}

/**
 * O livro reduzido ao que a exportação precisa: capítulos com texto e fotografias JPEG.
 * @param {{livro: object, capitulos: object[], autor?: string}} input
 */
export function livroParaExportar({ livro = {}, capitulos = [], autor = '' }) {
  const lista = capitulos
    .filter((c) => textos(c.texto))
    .map((c) => ({
      numero: c.numero,
      titulo: textos(c.titulo) || `Capítulo ${c.numero}`,
      texto: textos(c.texto),
      ficcao: Boolean(c.ficcao),
      fotos: (Array.isArray(c.fotos) ? c.fotos : [])
        .map((f) => ({ bytes: bytesDaImagem(f.src), legenda: textos(f.legenda) }))
        .filter((f) => f.bytes && dimensoesJpeg(f.bytes)),
    }));
  return {
    titulo: textos(livro.titulo) || 'O meu livro',
    categoria: textos(livro.categoriaNome),
    publico: textos(livro.publico),
    autor: textos(autor),
    data: new Date(),
    capitulos: lista,
    fotosIgnoradas: (capitulos || []).reduce(
      (total, c) =>
        total +
        (Array.isArray(c.fotos) ? c.fotos : []).filter(
          (f) => textos(f.src) && !(f.src || '').match(/^data:image\/jpe?g;base64,/i),
        ).length,
      0,
    ),
  };
}

// ————— PDF —————

function pecasDoLivro(livro) {
  const largura = PAGE.width - PAGE.margin * 2;
  const pecas = [
    { tipo: 'titulo', texto: livro.titulo },
    { tipo: 'centro', texto: livro.categoria },
    livro.autor && { tipo: 'centro', texto: livro.autor },
    livro.publico && { tipo: 'centro', texto: livro.publico },
    { tipo: 'centro', texto: formatarData(livro.data) },
    { tipo: 'quebra' },
    { tipo: 'h1', texto: 'Índice' },
    ...livro.capitulos.map((c) => ({ tipo: 'linha', texto: `${c.numero}. ${c.titulo}` })),
    { tipo: 'quebra' },
  ];
  for (const capitulo of livro.capitulos) {
    pecas.push({ tipo: 'h1', texto: `${capitulo.numero}. ${capitulo.titulo}` });
    if (capitulo.ficcao) {
      pecas.push({
        tipo: 'nota',
        texto: 'Conto inspirado em factos reais. Personagens e diálogos são ficção.',
      });
    }
    for (const foto of capitulo.fotos) {
      pecas.push({ tipo: 'imagem', bytes: foto.bytes, legenda: foto.legenda });
    }
    for (const paragrafo of capitulo.texto.split(/\n{2,}/)) {
      const limpo = paragrafo.replace(/\s*\n\s*/g, ' ').trim();
      if (limpo) pecas.push({ tipo: 'paragrafo', texto: limpo });
    }
    pecas.push({ tipo: 'quebra' });
  }
  void largura;
  return pecas;
}

const MESES = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
];
const formatarData = (data) =>
  `${data.getDate()} de ${MESES[data.getMonth()]} de ${data.getFullYear()}`;

/**
 * Compõe as páginas: cada página é uma lista de operações prontas para o fluxo PDF.
 * @returns {{paginas: {ops: string[], imagens: number[]}[], imagens: {bytes: Uint8Array, largura: number, altura: number}[]}}
 */
function paginar(livro) {
  const larguraUtil = PAGE.width - PAGE.margin * 2;
  const limiteY = PAGE.bottom;
  const paginas = [];
  const imagens = [];
  let pagina = null;
  let y = 0;

  const novaPagina = () => {
    pagina = { ops: [], imagens: [] };
    paginas.push(pagina);
    y = PAGE.height - PAGE.margin;
  };
  const garantirEspaco = (altura) => {
    if (!pagina || y - altura < limiteY) novaPagina();
  };
  const escrever = (texto, tamanho, negrito, x, linhaY) => {
    const fonte = negrito ? '/F2' : '/F1';
    pagina.ops.push(
      `BT ${fonte} ${tamanho} Tf 1 0 0 1 ${x.toFixed(2)} ${linhaY.toFixed(2)} Tm (${literalPdf(
        paraWinAnsi(texto),
      )}) Tj ET`,
    );
  };

  novaPagina();
  for (const peca of pecasDoLivro(livro)) {
    if (!peca) continue;
    if (peca.tipo === 'quebra') {
      if (pagina.ops.length) novaPagina();
      continue;
    }
    if (peca.tipo === 'titulo') {
      garantirEspaco(TITLE.leading * 2);
      y -= TITLE.leading;
      for (const linha of quebrarLinhas(peca.texto, larguraUtil, TITLE.size, true)) {
        escrever(linha, TITLE.size, true, PAGE.margin, y);
        y -= TITLE.leading;
      }
      y -= 10;
      continue;
    }
    if (peca.tipo === 'centro') {
      garantirEspaco(BODY.leading);
      const linha = quebrarLinhas(peca.texto, larguraUtil, BODY.size)[0] || '';
      const x = PAGE.margin + (larguraUtil - larguraDeTexto(linha, BODY.size)) / 2;
      escrever(linha, BODY.size, false, Math.max(PAGE.margin, x), y);
      y -= BODY.leading;
      continue;
    }
    if (peca.tipo === 'h1') {
      garantirEspaco(HEAD.leading * 2);
      y -= HEAD.leading;
      for (const linha of quebrarLinhas(peca.texto, larguraUtil, HEAD.size, true)) {
        escrever(linha, HEAD.size, true, PAGE.margin, y);
        y -= HEAD.leading;
      }
      y -= 8;
      continue;
    }
    if (peca.tipo === 'linha') {
      garantirEspaco(BODY.leading);
      escrever(peca.texto, BODY.size, false, PAGE.margin, y);
      y -= BODY.leading;
      continue;
    }
    if (peca.tipo === 'nota') {
      for (const linha of quebrarLinhas(peca.texto, larguraUtil, 10)) {
        garantirEspaco(BODY.leading);
        escrever(linha, 10, false, PAGE.margin, y);
        y -= BODY.leading * 0.9;
      }
      y -= 4;
      continue;
    }
    if (peca.tipo === 'paragrafo') {
      for (const linha of quebrarLinhas(peca.texto, larguraUtil, BODY.size)) {
        garantirEspaco(BODY.leading);
        escrever(linha, BODY.size, false, PAGE.margin, y);
        y -= BODY.leading;
      }
      y -= 6;
      continue;
    }
    if (peca.tipo === 'imagem') {
      const info = dimensoesJpeg(peca.bytes);
      if (!info) continue;
      const maxLargura = larguraUtil;
      const maxAltura = PAGE.height - PAGE.margin - limiteY - 40;
      let largura = maxLargura;
      let altura = (info.altura / info.largura) * largura;
      if (altura > maxAltura) {
        altura = maxAltura;
        largura = (info.largura / info.altura) * altura;
      }
      const legendaLinhas = peca.legenda ? quebrarLinhas(peca.legenda, larguraUtil, 9.5) : [];
      garantirEspaco(altura + legendaLinhas.length * 13 + 8);
      const x = PAGE.margin + (larguraUtil - largura) / 2;
      const indice = imagemUnica(imagens, peca.bytes, info);
      const nome = `Im${indice}`;
      pagina.imagens.push(indice);
      pagina.ops.push(
        `q ${largura.toFixed(2)} 0 0 ${altura.toFixed(2)} ${x.toFixed(2)} ${(y - altura).toFixed(2)} cm ${nome} Do Q`,
      );
      y -= altura + 10;
      for (const linha of legendaLinhas) {
        const cx = PAGE.margin + (larguraUtil - larguraDeTexto(linha, 9.5)) / 2;
        escrever(linha, 9.5, false, Math.max(PAGE.margin, cx), y);
        y -= 13;
      }
      y -= 4;
    }
  }
  // Números de página no pé, a partir da segunda.
  paginas.forEach((p, i) => {
    if (!i || !p.ops.length) return;
    const texto = String(i + 1);
    const x = PAGE.width / 2 - larguraDeTexto(texto, 9) / 2;
    p.ops.push(
      `BT /F1 9 Tf 1 0 0 1 ${x.toFixed(2)} ${(PAGE.bottom - 22).toFixed(2)} Tm (${literalPdf(texto)}) Tj ET`,
    );
  });
  return { paginas: paginas.filter((p) => p.ops.length), imagens };
}

/** Guarda cada imagem uma vez e devolve o seu número (1-based, como no PDF). */
function imagemUnica(imagens, bytes, info) {
  const existente = imagens.findIndex((i) => i.bytes === bytes);
  if (existente >= 0) return existente + 1;
  imagens.push({ bytes, largura: info.largura, altura: info.altura });
  return imagens.length;
}

/** Bytes → string binária (o PDF é escrito como bytes, sem compressão). */
function binario(bytes) {
  let saida = '';
  const passo = 8192;
  for (let i = 0; i < bytes.length; i += passo) {
    saida += String.fromCharCode.apply(null, bytes.subarray(i, i + passo));
  }
  return saida;
}

/**
 * O PDF do livro.
 * @param {ReturnType<typeof livroParaExportar>} livro
 * @returns {Uint8Array}
 */
export function buildPdf(livro) {
  const { paginas, imagens } = paginar(livro);

  const objectos = [];
  const adicionar = (conteudo) => {
    objectos.push(conteudo);
    return objectos.length; // 1-based
  };

  const fontes = [
    adicionar(
      '<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding >>',
    ),
    adicionar('<< /Type /Font /Subtype /Type1 /BaseFont /Times-Bold /Encoding /WinAnsiEncoding >>'),
  ];
  const objectosDeImagem = imagens.map((img) => {
    const dados = binario(img.bytes);
    return adicionar(
      `<< /Type /XObject /Subtype /Image /Width ${img.largura} /Height ${img.altura} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${dados.length} >>\n` +
        `stream\n${dados}\nendstream`,
    );
  });

  // Cada página precisa de saber os objectos de conteúdo antes de os nomear: dois passos.
  const paginasObj = [];
  const conteudosObj = paginas.map((p) =>
    adicionar(`<< /Length ${p.ops.join('\n').length} >>\nstream\n${p.ops.join('\n')}\nendstream`),
  );
  const recursosImagem = imagens.length
    ? ` /XObject << ${imagens.map((_, i) => `/Im${i + 1} ${objectosDeImagem[i]} 0 R`).join(' ')} >>`
    : '';
  for (let i = 0; i < paginas.length; i += 1) {
    paginasObj.push(
      adicionar(
        `<< /Type /Page /Parent PAGES 0 R /MediaBox [0 0 ${PAGE.width} ${PAGE.height}] ` +
          `/Resources << /Font << /F1 ${fontes[0]} 0 R /F2 ${fontes[1]} 0 R >>${recursosImagem} >> ` +
          `/Contents ${conteudosObj[i]} 0 R >>`,
      ),
    );
  }
  const paginasId = adicionar(
    `<< /Type /Pages /Count ${paginasObj.length} /Kids [${paginasObj
      .map((id) => `${id} 0 R`)
      .join(' ')}] >>`,
  );
  const catalogoId = adicionar(`<< /Type /Catalog /Pages ${paginasId} 0 R >>`);

  // Referências pendentes: «PAGES» passa a «N 0 R» depois de se saber o número.
  for (let i = 0; i < objectos.length; i += 1) {
    objectos[i] = objectos[i].replace(/PAGES 0 R/g, `${paginasId} 0 R`);
  }

  let saida = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const deslocamentos = [];
  objectos.forEach((conteudo, i) => {
    deslocamentos.push(saida.length);
    saida += `${i + 1} 0 obj\n${conteudo}\nendobj\n`;
  });
  const inicioXref = saida.length;
  saida += `xref\n0 ${objectos.length + 1}\n0000000000 65535 f \n`;
  for (const deslocamento of deslocamentos) {
    saida += `${String(deslocamento).padStart(10, '0')} 00000 n \n`;
  }
  saida +=
    `trailer\n<< /Size ${objectos.length + 1} /Root ${catalogoId} 0 R >>\n` +
    `startxref\n${inicioXref}\n%%EOF\n`;

  const bytes = new Uint8Array(saida.length);
  for (let i = 0; i < saida.length; i += 1) bytes[i] = saida.charCodeAt(i) & 0xff;
  return bytes;
}

// ————— ePub —————

const CRC_TABELA = (() => {
  const tabela = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    tabela[n] = c >>> 0;
  }
  return tabela;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) c = CRC_TABELA[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const utf8 = (texto) =>
  typeof TextEncoder === 'function'
    ? new TextEncoder().encode(texto)
    : new Uint8Array(globalThis.Buffer.from(texto, 'utf8'));

/**
 * Um zip sem compressão: é o que o ePub pede para o `mimetype` e serve para o resto.
 * @param {{nome: string, dados: Uint8Array}[]} ficheiros
 */
export function zipStore(ficheiros) {
  const locais = [];
  const centrais = [];
  let deslocamento = 0;
  const dataHora = () => {
    const d = new Date();
    return ((d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2)) & 0xffff;
  };
  const dataDia = () => {
    const d = new Date();
    return (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xffff;
  };

  for (const ficheiro of ficheiros) {
    const nome = utf8(ficheiro.nome);
    const dados = ficheiro.dados;
    const crc = crc32(dados);
    const local = new Uint8Array(30 + nome.length);
    const dv = new DataView(local.buffer);
    dv.setUint32(0, 0x04034b50, true);
    dv.setUint16(4, 20, true);
    dv.setUint16(6, 0, true);
    dv.setUint16(8, 0, true); // sem compressão
    dv.setUint16(10, dataHora(), true);
    dv.setUint16(12, dataDia(), true);
    dv.setUint32(14, crc, true);
    dv.setUint32(18, dados.length, true);
    dv.setUint32(22, dados.length, true);
    dv.setUint16(26, nome.length, true);
    dv.setUint16(28, 0, true);
    local.set(nome, 30);
    locais.push(local, dados);

    const central = new Uint8Array(46 + nome.length);
    const dc = new DataView(central.buffer);
    dc.setUint32(0, 0x02014b50, true);
    dc.setUint16(4, 20, true);
    dc.setUint16(6, 20, true);
    dc.setUint16(8, 0, true);
    dc.setUint16(10, 0, true);
    dc.setUint16(12, dataHora(), true);
    dc.setUint16(14, dataDia(), true);
    dc.setUint32(16, crc, true);
    dc.setUint32(20, dados.length, true);
    dc.setUint32(24, dados.length, true);
    dc.setUint16(28, nome.length, true);
    dc.setUint32(42, deslocamento, true);
    central.set(nome, 46);
    centrais.push(central);

    deslocamento += local.length + dados.length;
  }

  const tamanhoCentral = centrais.reduce((t, c) => t + c.length, 0);
  const fim = new Uint8Array(22);
  const df = new DataView(fim.buffer);
  df.setUint32(0, 0x06054b50, true);
  df.setUint16(8, ficheiros.length, true);
  df.setUint16(10, ficheiros.length, true);
  df.setUint32(12, tamanhoCentral, true);
  df.setUint32(16, deslocamento, true);

  const partes = [...locais, ...centrais, fim];
  const total = partes.reduce((t, p) => t + p.length, 0);
  const saida = new Uint8Array(total);
  let pos = 0;
  for (const parte of partes) {
    saida.set(parte, pos);
    pos += parte.length;
  }
  return saida;
}

const escaparXml = (texto) =>
  String(texto ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const CSS_EPUB = `body { font-family: Georgia, serif; line-height: 1.6; margin: 5%; }
h1 { font-size: 1.5em; margin: 1.2em 0 0.8em; }
h2 { font-size: 1.2em; }
p { margin: 0 0 0.9em; }
figure { margin: 0 0 1.2em; text-align: center; }
figure img { max-width: 100%; height: auto; }
figcaption { font-size: 0.9em; font-style: italic; color: #444; }
.nota { font-style: italic; color: #555; }
.cover { text-align: center; margin-top: 20%; }
.cover h1 { font-size: 2em; }
`;

/**
 * O ePub do livro: um capítulo por ficheiro XHTML, com as fotografias em JPEG.
 * @param {ReturnType<typeof livroParaExportar>} livro
 * @returns {Uint8Array}
 */
export function buildEpub(livro) {
  const ficheiros = [];
  const manifestImagens = [];
  const imagensEscritas = new Map();

  const comFoto = (foto) => {
    if (imagensEscritas.has(foto.bytes)) return imagensEscritas.get(foto.bytes);
    const indice = imagensEscritas.size + 1;
    const nome = `images/foto-${indice}.jpg`;
    imagensEscritas.set(foto.bytes, nome);
    ficheiros.push({ nome: `OEBPS/${nome}`, dados: foto.bytes });
    manifestImagens.push(`<item id="foto-${indice}" href="${nome}" media-type="image/jpeg"/>`);
    return nome;
  };

  const dataFmt = livro.data.toISOString().slice(0, 10);
  ficheiros.push({
    nome: 'OEBPS/text/titulo.xhtml',
    dados: utf8(`<?xml version="1.0" encoding="utf-8"?>
<!doctype html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="pt"><head>
<meta charset="utf-8"/><title>${escaparXml(livro.titulo)}</title>
<link rel="stylesheet" href="../styles/livro.css"/></head>
<body class="cover">
<h1>${escaparXml(livro.titulo)}</h1>
<p>${escaparXml(livro.categoria)}</p>
${livro.autor ? `<p>${escaparXml(livro.autor)}</p>` : ''}
${livro.publico ? `<p>${escaparXml(livro.publico)}</p>` : ''}
</body></html>`),
  });

  const capitulos = livro.capitulos.map((capitulo, i) => {
    const id = `cap-${i + 1}`;
    const paras = capitulo.texto
      .split(/\n{2,}/)
      .map((p) => p.replace(/\s*\n\s*/g, ' ').trim())
      .filter(Boolean)
      .map((p) => `<p>${escaparXml(p)}</p>`)
      .join('\n');
    const figuras = capitulo.fotos
      .map((foto) => {
        const href = comFoto(foto);
        return `<figure><img src="../${href}" alt="${escaparXml(foto.legenda || 'Fotografia')}"/>${
          foto.legenda ? `<figcaption>${escaparXml(foto.legenda)}</figcaption>` : ''
        }</figure>`;
      })
      .join('\n');
    ficheiros.push({
      nome: `OEBPS/text/${id}.xhtml`,
      dados: utf8(`<?xml version="1.0" encoding="utf-8"?>
<!doctype html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="pt"><head>
<meta charset="utf-8"/><title>${escaparXml(capitulo.titulo)}</title>
<link rel="stylesheet" href="../styles/livro.css"/></head>
<body>
<h1>${escaparXml(`${capitulo.numero}. ${capitulo.titulo}`)}</h1>
${capitulo.ficcao ? '<p class="nota">Conto inspirado em factos reais. Personagens e diálogos são ficção.</p>' : ''}
${figuras}
${paras}
</body></html>`),
    });
    return { id, titulo: capitulo.titulo };
  });

  ficheiros.push({ nome: 'OEBPS/styles/livro.css', dados: utf8(CSS_EPUB) });
  ficheiros.push({
    nome: 'OEBPS/nav.xhtml',
    dados: utf8(`<?xml version="1.0" encoding="utf-8"?>
<!doctype html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="pt">
<head><meta charset="utf-8"/><title>Índice</title></head>
<body>
<nav epub:type="toc" id="toc"><h1>Índice</h1><ol>
<li><a href="text/titulo.xhtml">Capa</a></li>
${capitulos
  .map((c) => `<li><a href="text/${c.id}.xhtml">${escaparXml(c.titulo)}</a></li>`)
  .join('\n')}
</ol></nav>
</body></html>`),
  });

  const identificador = `urn:uuid:livro-vivo-${dataFmt}-${crc32(utf8(livro.titulo)).toString(16)}`;
  ficheiros.push({
    nome: 'OEBPS/content.opf',
    dados: utf8(`<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="livro-id" xml:lang="pt">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="livro-id">${escaparXml(identificador)}</dc:identifier>
<dc:title>${escaparXml(livro.titulo)}</dc:title>
<dc:language>pt</dc:language>
${livro.autor ? `<dc:creator>${escaparXml(livro.autor)}</dc:creator>` : ''}
<meta property="dcterms:modified">${new Date().toISOString().replace(/\.\d+Z$/, 'Z')}</meta>
</metadata>
<manifest>
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
<item id="css" href="styles/livro.css" media-type="text/css"/>
<item id="titulo" href="text/titulo.xhtml" media-type="application/xhtml+xml"/>
${capitulos
  .map((c) => `<item id="${c.id}" href="text/${c.id}.xhtml" media-type="application/xhtml+xml"/>`)
  .join('\n')}
${manifestImagens.join('\n')}
</manifest>
<spine>
<itemref idref="titulo"/>
${capitulos.map((c) => `<itemref idref="${c.id}"/>`).join('\n')}
</spine>
</package>`),
  });

  ficheiros.unshift({ nome: 'mimetype', dados: utf8('application/epub+zip') });
  ficheiros.splice(1, 0, {
    nome: 'META-INF/container.xml',
    dados: utf8(`<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`),
  });

  return zipStore(ficheiros);
}

/** Nome de ficheiro seguro, com o título do livro. */
export function nomeDeExportacao(titulo, extensao) {
  const limpo = String(titulo || 'O meu livro')
    .normalize('NFC')
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return `${limpo || 'O meu livro'}.${extensao}`;
}
