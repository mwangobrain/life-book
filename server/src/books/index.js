// Livros — índice e capítulos escritos pelo Gemini a partir do acervo do utilizador.
// O serviço não toca na base de dados: devolve o que o modelo escreveu e quem grava é a rota.
// Regra de ouro: factos só do material fornecido; o que for inventado é marcado como ficção.
import { errors } from '../errors.js';
import { ProviderError, geminiJson } from '../vida/providers.js';
import { categoriaById, regrasDa } from './categories.js';

/** Limites do contrato §14. */
export const MAX_CAPITULOS = 25;
export const MAX_PALAVRAS = 2500;
/** Instrução do autor num pedido de melhoria (§14.6). */
export const MAX_INSTRUCAO = 600;
export const MIN_PAGINAS = 10;
export const MAX_PAGINAS = 400;

/** Quantas páginas cabem num capítulo (≈ 250 palavras por página impressa). */
const PAGINAS_POR_CAPITULO = 6;

/** Palavras de cada lista do material e caracteres por campo. */
const MAX_ITENS = 150;
const MAX_CAMPO = 4000;
const MAX_MATERIAIS_PADRAO = 40000;

export const FONTES_MATERIAL = Object.freeze(['memorias', 'pessoas', 'bens', 'vida']);

/** Conta palavras como o leitor as vê: sequências separadas por espaço. */
export const contarPalavras = (texto) =>
  String(texto || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;

/** Número de capítulos que a extensão em páginas pede (2 a 25). */
export function capitulosParaPaginas(paginas) {
  const paginasNum = Number.isFinite(paginas) ? paginas : MIN_PAGINAS;
  const pedidos = Math.ceil(paginasNum / PAGINAS_POR_CAPITULO);
  return Math.min(MAX_CAPITULOS, Math.max(2, pedidos));
}

const texto = (valor, max = MAX_CAMPO) =>
  String(valor == null ? '' : valor)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

function lista(valor, campos) {
  if (!Array.isArray(valor)) return [];
  return valor
    .slice(0, MAX_ITENS)
    .map((item) => {
      const origem = item && typeof item === 'object' ? item : {};
      const saida = {};
      Object.entries(campos).forEach(([campo, max]) => {
        saida[campo] = texto(origem[campo], max);
      });
      return saida;
    })
    .filter((item) => Object.values(item).some((v) => v));
}

/**
 * Formulário editorial do livro do zero (§25): o que o autor quer escrever, para quem,
 * com que tom, o que entra e o que fica de fora. Vai no prompt do índice e dos capítulos.
 */
export const TONS = Object.freeze([
  { id: 'afetuoso', nome: 'Afetuoso, como quem conta a um filho' },
  { id: 'sobrio', nome: 'Sóbrio e direto' },
  { id: 'cientifico', nome: 'Rigoroso, com datas e fontes' },
  { id: 'conversado', nome: 'Conversado, com a voz do dia a dia' },
  { id: 'literario', nome: 'Literário, com cuidado na frase' },
]);
export const BRIEFING_MAX = 2000;

/** Limpa o briefing. Devolve `null` quando não há nada de útil. */
export function normalizarBriefing(valor) {
  const origem = valor && typeof valor === 'object' ? valor : {};
  const tom = TONS.some((t) => t.id === origem.tom) ? origem.tom : 'afetuoso';
  const limpo = {
    tema: texto(origem.tema, BRIEFING_MAX),
    publico: texto(origem.publico, 160),
    tom,
    formato: texto(origem.formato, 160),
    incluir: texto(origem.incluir, BRIEFING_MAX),
    excluir: texto(origem.excluir, BRIEFING_MAX),
    nomes: texto(origem.nomes, 800),
  };
  const algum = Object.entries(limpo).some(([chave, valor]) => valor && !(chave === 'tom' && valor === 'afetuoso'));
  return algum ? limpo : null;
}

/** O briefing em linhas de prompt. */
function linhasDoBriefing(briefing) {
  if (!briefing) return [];
  const tom = TONS.find((t) => t.id === briefing.tom);
  return [
    'Briefing do autor para este livro:',
    briefing.tema ? `- Sobre o que é: ${briefing.tema}` : '',
    briefing.publico ? `- Para quem: ${briefing.publico}` : '',
    tom ? `- Tom: ${tom.nome}` : '',
    briefing.formato ? `- Formato que quer: ${briefing.formato}` : '',
    briefing.incluir ? `- Temas e coisas que têm de entrar: ${briefing.incluir}` : '',
    briefing.excluir ? `- O que não quer, ou não pode entrar: ${briefing.excluir}` : '',
    briefing.nomes ? `- Nomes e pessoas a respeitar (escreve-os assim): ${briefing.nomes}` : '',
    'O briefing manda sobre o material: se ele pedir algo que o material não tem, deixa o capítulo dizer o que falta em vez de inventar.',
  ].filter(Boolean);
}

/**
 * Material escolhido pelo cliente, já sem o que não interessa ao prompt.
 * O material vem do acervo que está no dispositivo: nunca é gravado no servidor.
 */
export function normalizarMaterial(material, maxChars = MAX_MATERIAIS_PADRAO) {
  const origem = material && typeof material === 'object' ? material : {};
  const limpo = {
    memorias: lista(origem.memorias, {
      titulo: 200,
      etapa: 40,
      data: 40,
      narrativa: MAX_CAMPO,
      pessoas: 300,
      lugar: 200,
    }),
    pessoas: lista(origem.pessoas, { nome: 160, relacao: 120, notas: MAX_CAMPO }),
    bens: lista(origem.bens, { etiqueta: 160, categoria: 80, descricao: MAX_CAMPO, data: 40 }),
    vida: lista(origem.vida, { titulo: 200, fonte: 120, resumo: 600, url: 500 }),
  };
  let restante = maxChars;
  let truncado = false;
  const cortar = (linhas) => {
    const ficam = [];
    for (const linha of linhas) {
      if (linha.length + 1 > restante) {
        truncado = true;
        break;
      }
      restante -= linha.length + 1;
      ficam.push(linha);
    }
    return ficam;
  };
  const linhas = {
    memorias: cortar(
      limpo.memorias.map(
        (m) =>
          `- ${m.titulo}${m.etapa ? ` (${m.etapa})` : ''}${m.data ? ` — ${m.data}` : ''}: ${m.narrativa}`,
      ),
    ),
    pessoas: cortar(
      limpo.pessoas.map((p) => `- ${p.nome}${p.relacao ? ` (${p.relacao})` : ''}: ${p.notas}`),
    ),
    bens: cortar(
      limpo.bens.map((b) => `- ${b.etiqueta}${b.categoria ? ` (${b.categoria})` : ''}: ${b.descricao}`),
    ),
    vida: cortar(limpo.vida.map((v) => `- ${v.titulo}${v.fonte ? ` [${v.fonte}]` : ''}: ${v.resumo}`)),
  };
  const conteudo = FONTES_MATERIAL.map((fonte) =>
    linhas[fonte].length ? `## ${fonte.toUpperCase()}\n${linhas[fonte].join('\n')}` : '',
  )
    .filter(Boolean)
    .join('\n\n');
  const total = FONTES_MATERIAL.reduce(
    (soma, fonte) => soma + limpo[fonte].length,
    0,
  );
  return { material: limpo, texto: conteudo, itens: total, truncado };
}

/** Termos com letra para procurar no material. */
const termosDe = (frase) =>
  String(frase || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 3);

/**
 * Escolhe as passagens do material mais próximas do capítulo pedido.
 * Sem termos em comum, entra o que existe pela ordem em que veio.
 */
export function excertoParaCapitulo(material, { titulo = '', resumo = '' } = {}, maxChars = 16000) {
  const termos = new Set([...termosDe(titulo), ...termosDe(resumo)]);
  const pontuadas = (material.memorias || []).map((m, i) => {
    const alvo = `${m.titulo} ${m.pessoas} ${m.lugar} ${m.narrativa}`;
    const pontos = termosDe(alvo).filter((t) => termos.has(t)).length;
    return { m, i, pontos };
  });
  pontuadas.sort((a, b) => b.pontos - a.pontos || a.i - b.i);
  const escolhidas = [];
  let restante = maxChars;
  for (const { m } of pontuadas) {
    const bloco = `### ${m.titulo}${m.data ? ` — ${m.data}` : ''}\n${m.narrativa}`;
    if (bloco.length > restante) continue;
    restante -= bloco.length;
    escolhidas.push(bloco);
  }
  return escolhidas.join('\n\n');
}

function contextoDoMaterial(material, limite = 6000) {
  return material.texto.length > limite
    ? `${material.texto.slice(0, limite)}\n[material cortado]`
    : material.texto;
}

function promptIndicePersonalizado({ briefing, titulo, publico, paginas, capitulos, material, fonteNomes }) {
  return [
    'És o editor de um livro pessoal que o autor vai escrever com a tua ajuda.',
    `O autor quer chamar-lhe "${titulo}" e quer cerca de ${paginas} páginas.`,
    ...linhasDoBriefing(briefing),
    `Público do livro: ${publico || (briefing && briefing.publico) || 'quem o autor escolher'}.`,
    `Propõe exatamente ${capitulos} capítulos que cumpram o briefing e tenham uma ordem que se leia de seguida.`,
    'Cada capítulo precisa de um título curto (até 70 caracteres) e de um resumo de 1 a 2 frases a dizer o que ali entra.',
    'Não inventes acontecimentos, pessoas nem datas: o índice descreve o que há de ser escrito, não factos.',
    material.itens
      ? `O autor deu também material de ${fonteNomes.join(', ')} (no fim); usa-o para dar títulos concretos quando servir ao briefing.`
      : 'Não há material escolhido: propõe o índice a partir do briefing, que o autor preencherá com as memórias.',
    'Regras:',
    '- Devolve apenas JSON com esta forma:',
    '{"capitulos":[{"titulo":"...","resumo":"..."}]}',
    material.itens ? 'Material:' : '',
    material.itens ? contextoDoMaterial(material) : '',
  ]
    .filter((linha) => linha !== '')
    .join('\n');
}

function promptIndice({ categoria, titulo, publico, paginas, capitulos, material, fonteNomes, briefing }) {
  if (briefing) {
    return promptIndicePersonalizado({ briefing, titulo, publico, paginas, capitulos, material, fonteNomes });
  }
  return [
    `És o editor de um livro de memórias pessoal, da categoria "${categoria.nome}".`,
    categoria.tom,
    `Público do livro: ${publico}.`,
    `O autor escolheu chamar-lhe "${titulo}" e quer cerca de ${paginas} páginas.`,
    `Propõe exatamente ${capitulos} capítulos: um índice que se leia de seguida e que cresça com a vida do autor.`,
    'Cada capítulo precisa de um título curto (até 70 caracteres) e de um resumo de 1 a 2 frases a dizer o que ali entra.',
    'Só podes propor capítulos que o material sustente; não inventes acontecimentos nem pessoas.',
    material.itens
      ? `O material disponível vem de ${fonteNomes.join(', ')} e está no fim. Usa-o para dar títulos concretos.`
      : 'Não há material escolhido: propõe um índice genérico desta categoria, que o autor preencherá depois.',
    categoria.ficcao
      ? 'Este livro é ficção inspirada em factos: o índice pode propor contos, com títulos literários.'
      : 'Este livro não é ficção: os títulos descrevem a vida real do autor.',
    'Regras:',
    ...regrasDa(categoria).map((r) => `- ${r}`),
    'Devolve apenas JSON com esta forma:',
    '{"capitulos":[{"titulo":"...","resumo":"..."}]}',
    material.itens ? 'Material:' : '',
    material.itens ? contextoDoMaterial(material) : '',
  ]
    .filter((linha) => linha !== '')
    .join('\n');
}

/** Índice do Gemini normalizado: sem capítulos utilizáveis é erro do fornecedor. */
export function normalizarIndice(raw, { max = MAX_CAPITULOS } = {}) {
  const proposta = Array.isArray(raw?.capitulos) ? raw.capitulos : [];
  const capitulos = [];
  for (const item of proposta) {
    const origem = item && typeof item === 'object' ? item : {};
    const titulo = texto(origem.titulo, 90);
    if (!titulo) continue;
    capitulos.push({ titulo, resumo: texto(origem.resumo, 400) });
    if (capitulos.length >= max) break;
  }
  if (!capitulos.length) {
    throw new ProviderError('invalid', 0, 'O Gemini não devolveu um índice utilizável.');
  }
  return capitulos;
}

function promptCapitulo({
  categoria,
  livro,
  capitulo,
  numero,
  total,
  material,
  excerto,
  anterior,
  fonteNomes,
  briefing,
}) {
  return [
    `És o escritor de um livro de memórias pessoal, da categoria "${categoria.nome}".`,
    categoria.tom,
    ...linhasDoBriefing(briefing),
    `Livro: "${livro.titulo}". Público: ${livro.publico}.`,
    `Escreves o capítulo ${numero} de ${total}: "${capitulo.titulo}".`,
    capitulo.resumo ? `O que este capítulo deve conter: ${capitulo.resumo}.` : '',
    anterior ? `Como terminou o capítulo anterior (para não repetir): ${anterior}` : '',
    'Entre 900 e 2200 palavras. Prosa corrida, sem títulos internos nem listas.',
    'Regras:',
    ...regrasDa(categoria).map((r) => `- ${r}`),
    material.itens
      ? `Usa só factos deste material (${fonteNomes.join(', ')}). O que não estiver aqui não existe.`
      : 'Não há material: escreve a partir do que a categoria permite, e nada de factos concretos inventados com nomes e datas.',
    'Devolve apenas JSON com esta forma:',
    '{"texto":"..."}',
    'Passagens do material:',
    excerto || contextoDoMaterial(material, 6000),
  ]
    .filter((linha) => linha !== '')
    .join('\n');
}

/**
 * Prompt do "Melhorar": o texto do autor é a base e manda.
 * Com rascunho, reescreve-se o que ele escreveu; sem rascunho, reescreve-se o
 * texto do capítulo seguindo a instrução. Factos só do rascunho e do material.
 */
function promptMelhoria({
  categoria,
  livro,
  capitulo,
  numero,
  total,
  material,
  excerto,
  instrucao,
  rascunho,
  base,
  fonteNomes,
  briefing,
}) {
  const partida = rascunho || base;
  return [
    `És o editor de um livro de memórias pessoal, da categoria "${categoria.nome}".`,
    categoria.tom,
    ...linhasDoBriefing(briefing),
    `Livro: "${livro.titulo}". Público: ${livro.publico}.`,
    `Reescreves o capítulo ${numero} de ${total}: "${capitulo.titulo}".`,
    capitulo.resumo ? `O que este capítulo deve conter: ${capitulo.resumo}.` : '',
    rascunho
      ? 'O autor escreveu o texto que vem no fim e é a base do capítulo. Reescreve-o como capítulo do livro, na mesma voz e no mesmo tom, sem perder um único facto, nome, data ou opinião que lá esteja.'
      : 'O texto atual do capítulo vem no fim. Reescreve-o seguindo o pedido do autor, sem perder os factos que lá estão.',
    'Não acrescentes acontecimentos, pessoas, datas nem lugares que não estejam no texto do autor ou no material: o que não estiver, não existe.',
    instrucao
      ? `Pedido do autor — o que quer ver neste capítulo: ${instrucao}`
      : 'O autor não escreveu um pedido: melhora a clareza e a fidelidade ao que o texto conta, sem lhe acrescentar nada.',
    rascunho
      ? 'Se o texto do autor vier em notas, listas ou frases soltas, transforma-o em prosa corrida pela ordem natural da história.'
      : '',
    'Escreve entre 900 e 2200 palavras, a não ser que o texto do autor seja claramente mais curto: nesse caso não o alongues com factos novos. Nunca passes de 2500 palavras. Prosa corrida, sem títulos internos nem listas.',
    'Regras:',
    ...regrasDa(categoria).map((r) => `- ${r}`),
    material.itens
      ? `Usa só factos deste material (${fonteNomes.join(', ')}) e do texto do autor.`
      : 'Não há material: não inventes factos concretos com nomes e datas fora do texto do autor.',
    'Devolve apenas JSON com esta forma:',
    '{"texto":"..."}',
    rascunho ? 'Texto do autor:' : 'Texto atual do capítulo:',
    partida,
    'Passagens do material:',
    excerto || contextoDoMaterial(material, 6000),
  ]
    .filter((linha) => linha !== '')
    .join('\n');
}

/** Texto do capítulo normalizado: sem cercas de código, cortado no limite de palavras. */
export function normalizarCapitulo(raw, maxPalavras = MAX_PALAVRAS) {
  let corpo = String(raw?.texto == null ? '' : raw.texto).trim();
  corpo = corpo.replace(/^```[a-z]*\n?/i, '').replace(/\n?```$/, '');
  if (!corpo.trim()) {
    throw new ProviderError('invalid', 0, 'O Gemini não devolveu texto para este capítulo.');
  }
  const palavras = corpo.split(/\s+/);
  let truncado = false;
  if (palavras.length > maxPalavras) {
    corpo = palavras.slice(0, maxPalavras).join(' ');
    truncado = true;
  }
  return { texto: corpo, palavras: contarPalavras(corpo), truncado };
}

function providerFailure(error) {
  if (error instanceof ProviderError) {
    if (error.kind === 'timeout') return errors.providerTimeout();
    if (error.kind === 'invalid') return errors.providerError(error.message);
    if (error.kind === 'missing_key') return errors.booksUnavailable([error.message]);
  }
  return errors.providerError();
}

/**
 * Serviço dos livros, com o Gemini injetável.
 * @param {{config: object, providers?: {gemini?: Function, fetchFn?: Function}}} options
 */
export function createBooksService({ config, providers = {} }) {
  const fetchFn = providers.fetchFn || fetch;
  const gemini =
    providers.gemini ||
    ((prompt) =>
      geminiJson({
        apiKey: config.geminiApiKey,
        model: config.geminiModel,
        timeoutMs: config.bookGeminiTimeoutMs,
        fetchFn,
        prompt,
      }));
  const hasGemini = Boolean(providers.gemini || config.geminiApiKey);
  const missingKeys = () => (hasGemini ? [] : ['GEMINI_API_KEY']);
  const maxMaterial = config.bookMaxMaterialChars || MAX_MATERIAIS_PADRAO;
  const maxPalavras = config.bookMaxChapterWords || MAX_PALAVRAS;

  function ensure() {
    const missing = missingKeys();
    if (missing.length) throw errors.booksUnavailable(missing);
  }

  const NOMES_FONTES = { memorias: 'memórias', pessoas: 'pessoas', bens: 'bens', vida: 'Vida Digital' };
  const nomesDasFontes = (fontes) => (fontes || []).map((id) => NOMES_FONTES[id]).filter(Boolean);

  /**
   * Índice proposto. Não grava nada.
   * @param {{categoriaId: string, titulo: string, publico: string, paginas: number, fontes?: string[], material?: object}} input
   */
  async function outline(input) {
    ensure();
    const categoria = categoriaById(input.categoriaId);
    if (!categoria) throw errors.validationError('Dados inválidos.', { categoria: 'Categoria desconhecida.' });
    const paginas = Math.min(MAX_PAGINAS, Math.max(MIN_PAGINAS, input.paginas || MIN_PAGINAS));
    const capitulos = capitulosParaPaginas(paginas);
    const material = normalizarMaterial(input.material, maxMaterial);
    const prompt = promptIndice({
      categoria,
      titulo: texto(input.titulo, 120) || categoria.nome,
      publico: texto(input.publico, 120) || categoria.publico,
      paginas,
      capitulos,
      material,
      fonteNomes: nomesDasFontes(input.fontes),
      briefing: input.briefing || null,
    });
    try {
      const raw = await gemini(prompt);
      const indice = normalizarIndice(raw, { max: Math.min(MAX_CAPITULOS, capitulos) });
      return { capitulos: indice, pedidos: capitulos, truncado: material.truncado };
    } catch (error) {
      throw providerFailure(error);
    }
  }

  /**
   * Capítulo escrito. Não grava nada.
   * @param {{categoriaId: string, livro: {titulo: string, publico: string}, capitulo: {titulo: string, resumo: string}, numero: number, total: number, fontes?: string[], material?: object, anterior?: string}} input
   */
  async function chapter(input) {
    ensure();
    const categoria = categoriaById(input.categoriaId);
    if (!categoria) throw errors.validationError('Dados inválidos.', { categoria: 'Categoria desconhecida.' });
    const material = normalizarMaterial(input.material, maxMaterial);
    const excerto = excertoParaCapitulo(material, input.capitulo);
    const prompt = promptCapitulo({
      categoria,
      livro: input.livro,
      capitulo: input.capitulo,
      numero: input.numero,
      total: input.total,
      material,
      excerto,
      anterior: texto(input.anterior, 600),
      fonteNomes: nomesDasFontes(input.fontes),
      briefing: input.briefing || null,
    });
    try {
      const raw = await gemini(prompt);
      return normalizarCapitulo(raw, maxPalavras);
    } catch (error) {
      throw providerFailure(error);
    }
  }

  /**
   * Capítulo reescrito a partir do que o autor escreve. Não grava nada:
   * quem grava é o PATCH do capítulo (§14.6).
   * @param {{categoriaId: string, livro: {titulo: string, publico: string}, capitulo: {titulo: string, resumo: string}, numero: number, total: number, fontes?: string[], material?: object, instrucao?: string, rascunho?: string, base?: string}} input
   */
  async function melhorar(input) {
    ensure();
    const categoria = categoriaById(input.categoriaId);
    if (!categoria) throw errors.validationError('Dados inválidos.', { categoria: 'Categoria desconhecida.' });
    const material = normalizarMaterial(input.material, maxMaterial);
    const excerto = excertoParaCapitulo(material, input.capitulo);
    const prompt = promptMelhoria({
      categoria,
      livro: input.livro,
      capitulo: input.capitulo,
      numero: input.numero,
      total: input.total,
      material,
      excerto,
      instrucao: texto(input.instrucao, MAX_INSTRUCAO),
      // O texto do autor mantém as quebras de linha: as listas dele contam.
      rascunho: String(input.rascunho || '').trim().slice(0, maxPalavras * 12),
      base: String(input.base || '').trim().slice(0, maxPalavras * 12),
      fonteNomes: nomesDasFontes(input.fontes),
      briefing: input.briefing || null,
    });
    try {
      const raw = await gemini(prompt);
      return normalizarCapitulo(raw, maxPalavras);
    } catch (error) {
      throw providerFailure(error);
    }
  }

  return { missingKeys, outline, chapter, melhorar };
}
export { ProviderError };

/**
 * Divide um livro já escrito em capítulos, sem IA (§25.3).
 *
 * Primeiro procura títulos de capítulo («Capítulo 3», «PARTE II», «# Título», uma linha
 * curta em maiúsculas seguida de espaço). Se não houver, corta em partes de ~1800
 * palavras que acabam num parágrafo. Nada é reescrito: o texto do autor fica igual.
 *
 * @param {string} textoLivro
 * @param {{maxCapitulos?: number, palavrasPorParte?: number}} [opcoes]
 * @returns {{titulo: string, texto: string, palavras: number}[]}
 */
export function dividirEmCapitulos(textoLivro, { maxCapitulos = MAX_CAPITULOS, palavrasPorParte = 1800 } = {}) {
  const bruto = String(textoLivro || '').replace(/\r\n?/g, '\n');
  const linhas = bruto.split('\n');
  const ehTitulo = (linha) => {
    const limpa = linha.trim();
    if (!limpa || limpa.length > 90) return false;
    if (/^#{1,3}\s+\S/.test(limpa)) return true;
    if (/^(cap[íi]tulo|parte|sec[çc][ãa]o|livro)\s+([0-9]+|[ivxlcdm]+)\b/i.test(limpa)) return true;
    // Linha curta em maiúsculas, sem ponto final: «A CASA DE ADOBE».
    if (limpa.length <= 70 && !/[.!?:;,]$/.test(limpa)) {
      const letras = limpa.replace(/[^\p{L}]/gu, '');
      if (letras.length >= 4 && letras === letras.toLocaleUpperCase('pt')) return true;
    }
    return false;
  };

  const capitulos = [];
  let titulo = '';
  let corpo = [];
  // «Capítulo 3» sozinho não é título: o leitor já numera, e repetir dava «3. Capítulo 3».
  const limparTitulo = (valor) => {
    const limpo = texto(valor, 120);
    if (/^(cap[íi]tulo|parte|sec[çc][ãa]o|livro)\s+([0-9]+|[ivxlcdm]+)$/i.test(limpo)) return '';
    return limpo;
  };
  const fechar = () => {
    const textoCap = corpo.join('\n').trim();
    if (!textoCap) return;
    capitulos.push({
      titulo: limparTitulo(titulo),
      texto: textoCap,
      palavras: contarPalavras(textoCap),
    });
  };
  for (const linha of linhas) {
    if (ehTitulo(linha)) {
      fechar();
      titulo = linha.trim().replace(/^#{1,3}\s+/, '').replace(/[*_]/g, '').trim();
      corpo = [];
      continue;
    }
    corpo.push(linha);
  }
  fechar();

  // Sem títulos: junta os parágrafos em partes do tamanho de um capítulo.
  if (capitulos.length < 2) {
    const paragrafos = bruto
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (!paragrafos.length) return [];
    const partes = [];
    let atual = [];
    let palavras = 0;
    for (const paragrafo of paragrafos) {
      const conta = contarPalavras(paragrafo);
      if (palavras && palavras + conta > palavrasPorParte) {
        partes.push(atual.join('\n\n'));
        atual = [];
        palavras = 0;
      }
      atual.push(paragrafo);
      palavras += conta;
    }
    if (atual.length) partes.push(atual.join('\n\n'));
    return partes.slice(0, maxCapitulos).map((textoParte, i) => ({
      titulo: `Parte ${i + 1}`,
      texto: textoParte,
      palavras: contarPalavras(textoParte),
    }));
  }

  // Capítulos a mais: junta o que passa do limite no último.
  if (capitulos.length > maxCapitulos) {
    const dentro = capitulos.slice(0, maxCapitulos - 1);
    const resto = capitulos.slice(maxCapitulos - 1);
    const juntos = resto.map((c) => `${c.titulo}\n\n${c.texto}`).join('\n\n');
    return [
      ...dentro,
      {
        titulo: texto(resto[0].titulo, 120) || 'Continuação',
        texto: juntos,
        palavras: contarPalavras(juntos),
      },
    ];
  }
  return capitulos;
}
