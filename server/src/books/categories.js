// Livros — as 12 categorias (contrato §14). Cada uma tem o seu próprio prompt:
// público, tom, estrutura sugerida e que fontes do sistema alimentam o livro.
// `privado` marca o que só o dono pode ler (cifrado no cliente, §14.4);
// `ficcao` marca o que é inventado a partir de factos e tem de ser dito como tal.

/** Fontes do sistema que um livro pode usar. */
export const FONTES = Object.freeze([
  { id: 'memorias', nome: 'Memórias' },
  { id: 'pessoas', nome: 'Pessoas' },
  { id: 'bens', nome: 'Bens' },
  { id: 'vida', nome: 'Vida Digital' },
]);

export const FONTE_IDS = Object.freeze(FONTES.map((f) => f.id));

const REGRAS_COMUNS = [
  'Escreve em português de Portugal, na primeira pessoa do singular, exceto nas cartas, que são dirigidas a alguém.',
  'Usa apenas os factos do material fornecido. Não inventes nomes, datas, lugares nem acontecimentos.',
  'Quando precisares de diálogo ou de cena que o material não dá, escreve-a mas assinala-a como ficção no fim desse parágrafo, entre parênteses retos: [ficção].',
  'Não uses listas de tópicos com travessões; escreve prosa corrida.',
];

/** @typedef {{id: string, nome: string, descricao: string, publico: string, estrutura: {titulo: string, proposito: string}[], fontes: string[], privado: boolean, ficcao: boolean, tom: string, regras?: string[]}} Categoria */

/** @type {ReadonlyArray<Categoria>} */
export const CATEGORIAS = Object.freeze([
  {
    id: 'memorias-netos',
    nome: 'Memórias para os netos',
    descricao:
      'A vida contada a crianças: como era o mundo quando cresceste, o que mudou e o que continua igual.',
    publico: 'Netos e bisnetos, a partir dos 8 anos',
    estrutura: [
      { titulo: 'A casa onde cresci', proposito: 'O lugar, os cheiros e as pessoas da infância.' },
      { titulo: 'A escola e os amigos', proposito: 'Aprender, brincar e as primeiras amizades.' },
      { titulo: 'A família de então', proposito: 'Pais, irmãos, avós e o que se fazia em conjunto.' },
      { titulo: 'O primeiro trabalho', proposito: 'A entrada no mundo dos adultos.' },
      { titulo: 'O mundo como era', proposito: 'O que não existia ainda e como se vivia sem isso.' },
      { titulo: 'O que quero que saibas', proposito: 'Ensinamentos e afetos para quem lê.' },
    ],
    fontes: ['memorias', 'pessoas', 'bens', 'vida'],
    privado: false,
    ficcao: false,
    tom: 'Afetuoso e claro. Explica o mundo antigo a uma criança de hoje: compara, dá exemplos concretos e evita palavras difíceis sem as explicar. Usa sobretudo as memórias da infância e da adolescência.',
    regras: [
      'Cada capítulo começa com uma cena concreta, não com uma lição.',
      'Explica tudo o que uma criança de hoje não conheceria (um objeto, um costume, uma moeda).',
    ],
  },
  {
    id: 'vida-profissional',
    nome: 'A minha vida profissional',
    descricao:
      'A obra técnica e científica: formação, teses, experiências, desafios, conquistas e lições.',
    publico: 'Colegas, discípulos, instituições e família',
    estrutura: [
      { titulo: 'Formação e teses', proposito: 'O percurso académico e o que cada trabalho provou.' },
      { titulo: 'Os primeiros trabalhos', proposito: 'Onde e com quem começou a carreira.' },
      { titulo: 'Experiências e projetos', proposito: 'O que se tentou, como se mediu e o que se aprendeu.' },
      { titulo: 'Desafios e erros', proposito: 'O que correu mal, com honestidade e rigor.' },
      { titulo: 'Conquistas e reconhecimento', proposito: 'Resultados, publicações, prémios e equipas.' },
      { titulo: 'Lições para quem continua', proposito: 'Conselhos concretos a quem segue a área.' },
    ],
    fontes: ['memorias', 'pessoas', 'bens', 'vida'],
    privado: false,
    ficcao: false,
    tom: 'Registo científico: rigoroso, datado e verificável. Distingue sempre o que é facto registado do que é interpretação pessoal. Cita instituições, datas e publicações quando o material as tiver.',
    regras: [
      'Cada capítulo pode ter uma breve nota metodológica, mas o corpo é narrativo.',
      'Nunca atribuas resultados ou prémios que o material não refira.',
    ],
  },
  {
    id: 'diario-privado',
    nome: 'Diário privado',
    descricao:
      'Entradas íntimas por data, sem público e sem polimento. Selado com a palavra-passe do envelope.',
    publico: 'Só o autor',
    estrutura: [
      { titulo: 'Antes de começar', proposito: 'O que este diário é e para quem existe.' },
      { titulo: 'Os dias que ficaram', proposito: 'Entradas datadas, na ordem em que aconteceram.' },
      { titulo: 'O que não disse a ninguém', proposito: 'O que só agora se escreve.' },
      { titulo: 'Hoje', proposito: 'O presente visto de dentro.' },
    ],
    fontes: ['memorias', 'pessoas', 'vida'],
    privado: true,
    ficcao: false,
    tom: 'Íntimo e sem censura, mas legível. Frases diretas, primeira pessoa, entradas curtas com data à cabeça quando o material tiver data.',
    regras: [
      'Não suavizes nem moralizes: escreve como se ninguém fosse ler.',
      'Não expliques o contexto a leitores externos; este texto não os tem.',
    ],
  },
  {
    id: 'vida-familiar',
    nome: 'Vida familiar',
    descricao:
      'A história partilhável da família: os que vieram antes, os filhos, a casa, as festas e as perdas.',
    publico: 'Filhos, netos e família alargada',
    estrutura: [
      { titulo: 'Os que vieram antes', proposito: 'Avós e raízes, com os nomes certos.' },
      { titulo: 'Como nos conhecemos', proposito: 'O casal, os encontros e as decisões.' },
      { titulo: 'Os filhos', proposito: 'Cada filho, a sua chegada e o seu feitio.' },
      { titulo: 'A casa e as rotinas', proposito: 'O que se fazia todos os dias.' },
      { titulo: 'Festas e perdas', proposito: 'O que se celebrava e o que se chorou.' },
      { titulo: 'O que ficou entre nós', proposito: 'Hábitos, ditos e afinidades que continuam.' },
    ],
    fontes: ['memorias', 'pessoas', 'bens'],
    privado: false,
    ficcao: false,
    tom: 'Caloroso e concreto. Escreve para ser lido em voz alta à mesa. Trata as pessoas pelo nome e pela relação familiar.',
    regras: ['Respeita a privacidade dos vivos: nada de segredos que o material não traga como memória.'],
  },
  {
    id: 'cartas-futuro',
    nome: 'Cartas para o futuro',
    descricao: 'Cartas datadas a pessoas concretas, para serem abertas numa data escolhida.',
    publico: 'Pessoas nomeadas, em datas futuras',
    estrutura: [
      { titulo: 'Carta de abertura', proposito: 'Porque se escrevem estas cartas e como devem ser lidas.' },
      { titulo: 'Cartas a cada pessoa', proposito: 'Uma carta por destinatário, datada e dirigida.' },
      { titulo: 'Palavras para os dias difíceis', proposito: 'O que dizer quando for preciso.' },
      { titulo: 'Encerramento', proposito: 'A última carta, sem destinatário marcado.' },
    ],
    fontes: ['memorias', 'pessoas', 'vida'],
    privado: true,
    ficcao: false,
    tom: 'Segunda pessoa, dirigida pelo nome a quem a carta se destina. Datada. Íntima, sem rodeios, como quem fala a alguém que ama.',
    regras: [
      'Cada capítulo é uma carta completa: saudação, corpo e despedida.',
      'Não inventes destinatários: usa as pessoas do material.',
    ],
  },
  {
    id: 'raizes-terra',
    nome: 'Raízes e terra',
    descricao: 'O lugar, a família, a cultura e a história local: de onde vens e o que te fez.',
    publico: 'Família e comunidade local',
    estrutura: [
      { titulo: 'A terra e a casa', proposito: 'O lugar físico, o clima, o trabalho da terra.' },
      { titulo: 'Os nomes da família', proposito: 'Apelidos, origens e migrações.' },
      { titulo: 'Ofícios e costumes', proposito: 'O que se fazia, como e com que instrumentos.' },
      { titulo: 'A história do lugar', proposito: 'O que aconteceu ali antes e durante a tua vida.' },
      { titulo: 'O que mudou e o que resiste', proposito: 'A comparação entre o antes e o agora.' },
    ],
    fontes: ['memorias', 'pessoas', 'bens', 'vida'],
    privado: false,
    ficcao: false,
    tom: 'Narrativo e descritivo, com os nomes locais certos. Trata a paisagem como personagem.',
    regras: ['Quando falares de história local, marca o que vem de fonte e o que é memória de família.'],
  },
  {
    id: 'valores-ensinamentos',
    nome: 'Valores e ensinamentos',
    descricao: 'O testamento ético em forma de livro: o que recebeste, o que escolheste e o que pedes.',
    publico: 'Filhos, netos e quem herdar as decisões',
    estrutura: [
      { titulo: 'O que recebi', proposito: 'As lições que vieram de casa.' },
      { titulo: 'O que escolhi', proposito: 'As ruturas e as convicções próprias.' },
      { titulo: 'Como decido', proposito: 'Critérios concretos para as escolhas difíceis.' },
      { titulo: 'O que peço a quem fica', proposito: 'Pedidos claros, sem chantagem emocional.' },
    ],
    fontes: ['memorias', 'pessoas', 'vida'],
    privado: false,
    ficcao: false,
    tom: 'Sóbrio e direto, em parágrafos curtos. Cada capítulo defende uma ideia com uma história concreta que a sustente.',
    regras: ['Nada de moralismos vazios: cada valor tem de vir de um episódio do material.'],
  },
  {
    id: 'cronologia-comentada',
    nome: 'Cronologia comentada',
    descricao: 'A vida em datas, com um comentário pessoal em cada uma.',
    publico: 'Família e investigadores da história familiar',
    estrutura: [
      { titulo: 'Primeiros anos', proposito: 'Datas da infância e da adolescência.' },
      { titulo: 'Anos de formação', proposito: 'Estudos, mudanças de cidade e primeiros empregos.' },
      { titulo: 'Anos de trabalho', proposito: 'Carreira, projetos e responsabilidades.' },
      { titulo: 'Anos de família', proposito: 'Casamentos, filhos, casas e perdas.' },
      { titulo: 'Anos recentes', proposito: 'O que mudou e o que continua.' },
    ],
    fontes: ['memorias', 'pessoas', 'bens', 'vida'],
    privado: false,
    ficcao: false,
    tom: 'Datas à cabeça de cada entrada (ano, e mês quando existir), seguidas de um comentário de duas a cinco frases.',
    regras: [
      'Ordena por data. Sem data no material, a entrada não entra: não inventes datas.',
      'Marca com o ano no início de cada parágrafo.',
    ],
  },
  {
    id: 'retratos-pessoas',
    nome: 'Retratos de pessoas',
    descricao: 'Um capítulo por pessoa que marcou a vida, com o que se deve a cada uma.',
    publico: 'Família e amigos retratados',
    estrutura: [
      { titulo: 'Abertura', proposito: 'Porque se escrevem retratos e como os ler.' },
      { titulo: 'Um capítulo por pessoa', proposito: 'A vida de cada pessoa e o que ficou dela em ti.' },
      { titulo: 'Gente que partiu', proposito: 'Os que já não estão, com cuidado e afeto.' },
      { titulo: 'O que devo a cada um', proposito: 'A dívida de gratidão, nome a nome.' },
    ],
    fontes: ['pessoas', 'memorias', 'vida'],
    privado: false,
    ficcao: false,
    tom: 'Retrato afetuoso e justo: qualidades, contradições e uma cena concreta por pessoa.',
    regras: [
      'Um capítulo, uma pessoa. O título é o nome da pessoa.',
      'Só retrata quem está no material; não inventes pessoas.',
    ],
  },
  {
    id: 'ficcao-inspirada',
    nome: 'Ficção inspirada na minha vida',
    descricao: 'Contos a partir de factos reais, assumidamente ficção.',
    publico: 'Leitores em geral, família incluída',
    estrutura: [
      { titulo: 'Nota ao leitor', proposito: 'O que é facto e o que é invenção neste livro.' },
      { titulo: 'Contos', proposito: 'Um conto por episódio, com nomes e cenas recriados.' },
      { titulo: 'O que ficou de fora', proposito: 'O que a ficção não contou, e porquê.' },
    ],
    fontes: ['memorias', 'pessoas', 'bens'],
    privado: false,
    ficcao: true,
    tom: 'Conto literário: cena, conflito e desfecho. Podes mudar nomes e juntar episódios.',
    regras: [
      'Cada capítulo começa com a nota: “Conto inspirado em factos reais. Personagens e diálogos são ficção.”',
      'Nunca apresentes como facto o que foi inventado.',
    ],
  },
  {
    id: 'viagens-lugares',
    nome: 'Viagens e lugares',
    descricao: 'As viagens e os lugares que ficaram: o que se viu, quem se conheceu, o que se trouxe.',
    publico: 'Família, amigos e companheiros de viagem',
    estrutura: [
      { titulo: 'A primeira viagem', proposito: 'A saída de casa e o primeiro espanto.' },
      { titulo: 'Cidades', proposito: 'As cidades que marcaram, com ruas e cheiros.' },
      { titulo: 'Mares e montanhas', proposito: 'A natureza como experiência.' },
      { titulo: 'Viagens que correram mal', proposito: 'Os atrasos, as doenças, os imprevistos.' },
      { titulo: 'O que trago de cada lugar', proposito: 'Objetos, pessoas e lições que ficaram.' },
    ],
    fontes: ['memorias', 'bens', 'pessoas', 'vida'],
    privado: false,
    ficcao: false,
    tom: 'Narrativa de viagem: lugar, encontro, imprevisto. Com cheiros, sons e comida.',
    regras: ['Nunca inventes viagens: só os lugares e as datas que o material tem.'],
  },
  {
    id: 'album-ilustrado',
    nome: 'Álbum ilustrado',
    descricao: 'Narrativa curta em pranchas, cada uma com uma fotografia do acervo.',
    publico: 'Crianças da família e quem folheia',
    estrutura: [
      { titulo: 'Abertura', proposito: 'Uma prancha que apresenta o álbum.' },
      { titulo: 'Pranchas', proposito: 'Uma prancha por fotografia, com duas a quatro frases.' },
      { titulo: 'Legenda final', proposito: 'Quem aparece, onde e quando, sem invenções.' },
    ],
    fontes: ['memorias', 'bens', 'pessoas'],
    privado: false,
    ficcao: false,
    tom: 'Texto curto de álbum: duas a quatro frases por prancha, no presente, como quem aponta a fotografia.',
    regras: [
      'Cada capítulo corresponde a uma fotografia do acervo e diz qual é.',
      'Não descrevas o que não se vê na fotografia nem no material.',
    ],
  },

  // ——— Categorias do sistema (§25): não aparecem como capas na biblioteca, mas os
  // livros que delas nascem precisam de nome e de regras próprias.
  {
    id: 'personalizado',
    nome: 'Livro do zero',
    descricao: 'Um livro teu, fora das doze categorias: o índice nasce do formulário editorial.',
    publico: 'Quem tu escolheres',
    estrutura: [],
    fontes: ['memorias', 'pessoas', 'bens', 'vida'],
    privado: false,
    ficcao: false,
    sistema: true,
    tom: 'Segue o briefing do autor: o tema, o tom e o público que ele indicou mandam sobre qualquer sugestão da casa.',
    regras: [
      'Segue o briefing do autor à letra: o que ele pediu para incluir entra, o que pediu para deixar de fora não entra.',
      'Não inventes uma vida que o material não conte: onde faltar, pergunta ao autor no fim do capítulo, numa linha começada por «Falta saber:».',
    ],
  },
  {
    id: 'importado',
    nome: 'Livro trazido',
    descricao: 'Um livro que já estava escrito e foi trazido para a biblioteca, para ler, exportar e partilhar.',
    publico: 'Quem tu escolheres',
    estrutura: [],
    fontes: [],
    privado: false,
    ficcao: false,
    sistema: true,
    tom: 'O texto é do autor: não se escreve nem se reescreve nada.',
    regras: ['Este livro não é escrito pela casa: o texto é do autor, tal como chegou.'],
  },
]);


const BY_ID = new Map(CATEGORIAS.map((c) => [c.id, c]));

/** Categoria pelo id, ou `undefined`. */
export const categoriaById = (id) => BY_ID.get(id);

/** As regras do prompt: as da categoria e as comuns. */
export const regrasDa = (categoria) => [...(categoria.regras || []), ...REGRAS_COMUNS];

/** Forma pública: o que o cliente recebe em `GET /books/categories` (sem o prompt interno). */
export function publicCategoria(categoria) {
  return {
    id: categoria.id,
    nome: categoria.nome,
    descricao: categoria.descricao,
    publico: categoria.publico,
    estrutura: categoria.estrutura.map((e) => ({ titulo: e.titulo, proposito: e.proposito })),
    fontes: FONTES.filter((f) => categoria.fontes.includes(f.id)).map((f) => ({ ...f })),
    privado: categoria.privado,
    ficcao: categoria.ficcao,
  };
}

/** As 12 categorias na forma pública (as do sistema ficam de fora: não são capas). */
export const publicCategorias = () =>
  CATEGORIAS.filter((c) => !c.sistema).map(publicCategoria);
