/** Biblioteca de livros escritos com IA: vocabulário, material do acervo e exportação. */
import { BEM_CATEGORIES, STAGES } from './constants.js';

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
    data: textos(m.date),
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
  @media print { .no-print { display: none; } }
`;

/**
 * O livro inteiro num ficheiro HTML autónomo, com o mesmo desenho da impressão.
 * @param {{livro: object, capitulos: {numero: number, titulo: string, texto: string, ficcao?: boolean}[], autor?: string}} input
 */
export function livroEmHtml({ livro, capitulos = [], autor = '' }) {
  const escritos = capitulos.filter((c) => textos(c.texto));
  const indice = escritos
    .map((c) => `<li>${escapar(c.numero)}. ${escapar(c.titulo || `Capítulo ${c.numero}`)}</li>`)
    .join('\n');
  const corpo = escritos
    .map(
      (c) => `<section class="chapter">
  <h2>${escapar(c.numero)}. ${escapar(c.titulo || `Capítulo ${c.numero}`)}</h2>
  ${c.ficcao ? '<p class="ficcao">Conto inspirado em factos reais. Personagens e diálogos são ficção.</p>' : ''}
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
