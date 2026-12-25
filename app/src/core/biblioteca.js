/** Biblioteca de livros escritos com IA: vocabulário, material do acervo e exportação. */
import { BEM_CATEGORIES, STAGES } from './constants.js';
import { formatDate, formatPartial } from './dates.js';

/** Estados do livro e do capítulo (contrato §14). */
export const ESTADOS_LIVRO = Object.freeze({
  rascunho: 'Rascunho',
  em_edicao: 'Em edição',
  aprovado: 'Aprovado',
});

export const ESTADOS_CAPITULO = Object.freeze({
  vazio: 'Por escrever',
  gerado: 'Gerado',
  revisto: 'Revisto',
  aprovado: 'Aprovado',
});

export const MAX_CAPITULOS = 25;
export const MAX_PALAVRAS = 2500;
/** Caracteres da instrução do "Melhorar" (contrato §14.6). */
export const MAX_INSTRUCAO = 600;
export const MIN_PAGINAS = 10;
export const MAX_PAGINAS = 400;

/** Páginas por capítulo: a mesma conta do servidor (25 no máximo). */
export const capitulosParaPaginas = (paginas) => {
  const numero = Number.isFinite(Number(paginas)) ? Number(paginas) : 40;
  return Math.min(MAX_CAPITULOS, Math.max(2, Math.ceil(numero / 6)));
};

/** As mesmas palavras que o servidor conta. */
export const contarPalavras = (texto) =>
  String(texto || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;

/** Acima do limite o autor tem de cortar; nunca cortamos por ele. */
export const dentroDoLimite = (texto) => contarPalavras(texto) <= MAX_PALAVRAS;

/** Etapas que o assistente oferece como filtro das memórias. */
export const ETAPAS = STAGES.map((s) => ({ id: s.id, name: s.name }));

const textos = (valor) => String(valor || '').trim();

/** A categoria que compõe fotografias do acervo. As outras não mudam de comportamento. */
export const CATEGORIA_ALBUM = 'album-ilustrado';

/** Fotografias por capítulo: mais do que isto não cabe numa prancha. */
export const MAX_FOTOS_CAPITULO = 3;

/** Lado máximo da fotografia embutida no ficheiro exportado. */
export const MAX_LADO_FOTO = 1400;

/** A partir daqui o ficheiro exportado é pesado e o autor é avisado. */
export const LIMITE_FICHEIRO_MB = 15;

/**
 * Material do acervo que vai no pedido ao servidor (nunca fica lá guardado).
 * Só entram as fontes que o autor escolheu; as memórias podem ser filtradas por etapa.
 * @param {{all: (name: string) => object[]}} repo
 * @param {{fontes?: string[], etapas?: string[]}} escolha
 */
export function materialDoAcervo(repo, { fontes = [], etapas = [] } = {}) {
  const incluir = (id) => fontes.includes(id);
  const memoriaEm = (m) => ({
    titulo: textos(m.title),
    etapa: textos(m.stage),
    // O livro fala do tempo em que aconteceu, não do dia em que foi escrito.
    data: m.happenedAt ? formatPartial(m.happenedAt, m.happenedPrecision || 'dia') : textos(m.date),
    narrativa: textos(m.narrative),
    pessoas: textos(m.people),
    lugar: textos(m.place),
  });
  const material = { memorias: [], pessoas: [], bens: [], vida: [] };
  if (incluir('memorias')) {
    material.memorias = repo
      .all('memories')
      .filter((m) => textos(m.title) || textos(m.narrative))
      .filter((m) => !etapas.length || etapas.includes(m.stage))
      .map(memoriaEm);
  }
  if (incluir('pessoas')) {
    material.pessoas = repo
      .all('people')
      .map((p) => ({ nome: textos(p.name), relacao: textos(p.relation), notas: textos(p.notes) }))
      .filter((p) => p.nome);
  }
  if (incluir('bens')) {
    material.bens = repo
      .all('bens')
      .map((b) => ({
        etiqueta: textos(b.label),
        categoria: BEM_CATEGORIES[b.category] || '',
        descricao: textos(b.description),
        data: textos(b.acquisition_date),
      }))
      .filter((b) => b.etiqueta);
  }
  if (incluir('vida')) {
    material.vida = repo
      .all('vidaFindings')
      .filter((f) => f.veredicto !== 'falso')
      .map((f) => ({
        titulo: textos(f.titulo),
        fonte: textos(f.fonte),
        resumo: textos(f.resumo),
        url: textos(f.url),
      }))
      .filter((f) => f.titulo);
  }
  return material;
}

/** Quantos itens o material leva — para o assistente dizer o que vai ser usado. */
export function contarMaterial(material) {
  return {
    memorias: (material.memorias || []).length,
    pessoas: (material.pessoas || []).length,
    bens: (material.bens || []).length,
    vida: (material.vida || []).length,
  };
}

/** Legenda sugerida a partir da memória: a data e o lugar que já lá estão. */
export function legendaSugerida(memoria = {}) {
  const data = memoria.happenedAt
    ? formatPartial(memoria.happenedAt, memoria.happenedPrecision || 'dia')
    : formatDate(memoria.date);
  const lugar = textos(memoria.place);
  return [data, lugar].filter(Boolean).join(' — ') || textos(memoria.title);
}

/** Fotografias que o acervo dá ao álbum: as memórias que têm imagem guardada. */
export function fotosDoAcervo(memorias = []) {
  return memorias
    .filter((m) => textos(m.imageId))
    .map((m) => ({
      imageId: textos(m.imageId),
      memoriaId: m.id || '',
      titulo: textos(m.title),
      data: textos(m.date),
      lugar: textos(m.place),
      legenda: legendaSugerida(m),
      personalizada: false,
      capitulo: null,
    }));
}

/** Álbum vazio: sem fotografias escolhidas o livro cria-se na mesma. */
export const albumVazio = () => ({ fotos: [] });

/** Uma fotografia do álbum, com os campos que o ecrã e a exportação entendem. */
function normalizarFoto(valor) {
  const imageId = textos(valor && valor.imageId);
  if (!imageId) return null;
  const numero = Number(valor.capitulo);
  return {
    imageId,
    memoriaId: textos(valor.memoriaId),
    titulo: textos(valor.titulo),
    data: textos(valor.data),
    lugar: textos(valor.lugar),
    legenda: textos(valor.legenda),
    personalizada: valor.personalizada === true,
    capitulo: Number.isInteger(numero) && numero > 0 ? numero : null,
  };
}

/** Lê o álbum guardado no dispositivo, sem confiar no que lá está. */
export function lerAlbum(valor) {
  const fotos = Array.isArray(valor && valor.fotos) ? valor.fotos : [];
  return {
    fotos: fotos.reduce((lista, bruto) => {
      const foto = normalizarFoto(bruto);
      if (foto && !lista.some((f) => f.imageId === foto.imageId)) lista.push(foto);
      return lista;
    }, []),
  };
}

/** Fotografias atribuídas a um capítulo, pela ordem em que foram escolhidas. */
export const fotosDoCapitulo = (album, numero) =>
  lerAlbum(album).fotos.filter((f) => f.capitulo === Number(numero));

/**
 * Novo álbum com as fotografias escolhidas no acervo. As que já estavam ficam
 * com a sua legenda e o seu capítulo; as que saírem da escolha saem do álbum.
 */
export function escolherFotos(album, disponiveis = [], escolhidas = []) {
  const atuais = new Map(lerAlbum(album).fotos.map((f) => [f.imageId, f]));
  return {
    fotos: disponiveis.reduce((lista, foto) => {
      if (!escolhidas.includes(foto.imageId)) return lista;
      const guardada = atuais.get(foto.imageId) || normalizarFoto(foto);
      if (guardada) lista.push(guardada);
      return lista;
    }, []),
  };
}

/** Atribui a fotografia a um capítulo (com `null`, tira-a de lá). Máximo 3 por capítulo. */
export function atribuirFoto(album, imageId, numero) {
  const atual = lerAlbum(album);
  if (!atual.fotos.some((f) => f.imageId === imageId)) {
    throw new Error('Essa fotografia não está no álbum.');
  }
  const destino = numero === null || numero === undefined || numero === '' ? null : Number(numero);
  if (destino !== null && (!Number.isInteger(destino) || destino < 1)) {
    throw new Error('Escolhe um capítulo da lista.');
  }
  if (destino !== null) {
    const ocupadas = atual.fotos.filter((f) => f.capitulo === destino && f.imageId !== imageId);
    if (ocupadas.length >= MAX_FOTOS_CAPITULO) {
      throw new Error(
        `O capítulo ${destino} já tem ${MAX_FOTOS_CAPITULO} fotografias. Tira uma antes de pôr outra.`,
      );
    }
  }
  return {
    ...atual,
    fotos: atual.fotos.map((f) => (f.imageId === imageId ? { ...f, capitulo: destino } : f)),
  };
}

/** Troca a legenda de uma fotografia: passa a ser a legenda do autor. */
export function legendaDaFoto(album, imageId, legenda) {
  const atual = lerAlbum(album);
  if (!atual.fotos.some((f) => f.imageId === imageId)) {
    throw new Error('Essa fotografia não está no álbum.');
  }
  return {
    ...atual,
    fotos: atual.fotos.map((f) =>
      f.imageId === imageId ? { ...f, legenda: textos(legenda), personalizada: true } : f,
    ),
  };
}

/** Legenda a mostrar: a do autor quando existe; senão a que a memória sugere. */
export function legendaEmUso(foto, memorias = []) {
  if (!foto) return '';
  if (foto.personalizada) return textos(foto.legenda);
  const memoria = memorias.find((m) => m.id === foto.memoriaId);
  return memoria ? legendaSugerida(memoria) : textos(foto.legenda);
}

/** Tamanho do ficheiro em bytes, como chegaria ao disco. */
export const bytesDoHtml = (html) => new TextEncoder().encode(String(html || '')).length;

/** Tamanho legível: '2,4 MB'. */
export const megabytes = (bytes) => {
  const valor = Number(bytes) || 0;
  return `${(valor / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
};

/** Aviso quando o ficheiro exportado passa do limite; '' quando está bem. */
export function avisoDeTamanho(bytes) {
  if (!Number.isFinite(bytes) || bytes <= LIMITE_FICHEIRO_MB * 1024 * 1024) return '';
  return `O ficheiro ficou com ${megabytes(bytes)}: as fotografias ocupam muito espaço e pode custar a abrir noutro dispositivo. Tira algumas do álbum para o ficheiro ficar mais leve.`;
}

/** Nome de ficheiro a partir do título: sem acentos, sem sinais, com espaços. */
export function nomeDeFicheiro(titulo, extensao = 'html') {
  const limpo = String(titulo || 'livro')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 80);
  return `${limpo || 'Livro'}.${extensao}`;
}

/** Tudo o que se lê por fora fica ligado à cifra do capítulo. */
export const aadDoCapitulo = (bookId, numero) => `livro-vivo/livro/${bookId}/${numero}`;

const escapar = (valor) =>
  String(valor == null ? '' : valor)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const paragrafos = (texto) =>
  String(texto || '')
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${escapar(p)}</p>`)
    .join('\n');

/** Pranchas do capítulo: a fotografia embutida em data URL e a sua legenda. */
const pranchas = (fotos = []) =>
  (Array.isArray(fotos) ? fotos : [])
    .filter((f) => f && textos(f.src))
    .map((f) => {
      const legenda = textos(f.legenda);
      const alt = textos(f.alt) || legenda || 'Fotografia do acervo';
      return `<figure class="plate">
  <img src="${escapar(f.src)}" alt="${escapar(alt)}">
  ${legenda ? `<figcaption>${escapar(legenda)}</figcaption>` : ''}
</figure>`;
    })
    .join('\n');

const CSS_EXPORT = `
  @page { size: A4; margin: 20mm 18mm; }
  body { background: #fff; color: #111; font-family: Georgia, "Times New Roman", serif;
    font-size: 11pt; line-height: 1.6; margin: 0 auto; max-width: 150mm; }
  .cover { height: 230mm; display: flex; flex-direction: column; justify-content: center;
    align-items: center; text-align: center; gap: 1rem; }
  .cover h1 { font-size: 28pt; margin: 0; }
  .contents { break-before: page; }
  .contents ol { padding-left: 1.2em; }
  .chapter { break-before: page; }
  .chapter h2 { font-size: 18pt; margin-bottom: 1.5rem; }
  .chapter h3 { font-size: 13pt; }
  p { margin: 0 0 0.9em; orphans: 3; widows: 3; }
  .ficcao { font-style: italic; color: #555; }
  .plate { margin: 0 0 1.2em; break-inside: avoid; page-break-inside: avoid; }
  .plate img { display: block; max-width: 100%; max-height: 120mm; width: auto; height: auto;
    margin: 0 auto; }
  .plate figcaption { margin-top: 0.4em; font-size: 10pt; font-style: italic; color: #444;
    text-align: center; }
  @media print { .no-print { display: none; } }
`;

/**
 * O livro inteiro num ficheiro HTML autónomo, com o mesmo desenho da impressão.
 * As fotografias entram já em data URL: o ficheiro abre sem rede.
 * @param {{livro: object, capitulos: {numero: number, titulo: string, texto: string, ficcao?: boolean, fotos?: {src: string, legenda?: string, alt?: string}[]}[], autor?: string}} input
 */
export function livroEmHtml({ livro, capitulos = [], autor = '' }) {
  const escritos = capitulos.filter((c) => textos(c.texto));
  // O <ol> já numera: repetir o número aqui dava "1. 1. A casa".
  const indice = escritos
    .map((c) => `<li>${escapar(c.titulo || `Capítulo ${c.numero}`)}</li>`)
    .join('\n');
  const corpo = escritos
    .map(
      (c) => `<section class="chapter">
  <h2>${escapar(c.numero)}. ${escapar(c.titulo || `Capítulo ${c.numero}`)}</h2>
  ${c.ficcao ? '<p class="ficcao">Conto inspirado em factos reais. Personagens e diálogos são ficção.</p>' : ''}
  ${pranchas(c.fotos)}
  ${paragrafos(c.texto)}
</section>`,
    )
    .join('\n');
  return `<!doctype html>
<html lang="pt">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapar(livro.titulo)}</title>
<style>${CSS_EXPORT}</style>
</head>
<body class="book">
<header class="cover">
  <p>O Livro Vivo de</p>
  <h1>${escapar(livro.titulo)}</h1>
  <p>${escapar(livro.categoriaNome || '')}${autor ? ` — ${escapar(autor)}` : ''}</p>
  <p>${escapar(livro.publico || '')}</p>
</header>
<nav class="contents" aria-label="Índice">
  <h2>Índice</h2>
  <ol>
${indice}
  </ol>
</nav>
${corpo}
</body>
</html>
`;
}
