/** Vocabulário fixo da aplicação: etapas, emoções, perguntas, rotas e listas de opções. */

/** @typedef {'infantil'|'adolescente'|'juventude'|'adulto'|'maturidade'} StageId */

/** Etapas da vida, por ordem. `from` é a idade em que começam. */
export const STAGES = Object.freeze([
  { id: 'infantil', name: 'Infância', from: 0, range: 'até aos 11 anos' },
  { id: 'adolescente', name: 'Adolescência', from: 12, range: '12 a 17 anos' },
  { id: 'juventude', name: 'Juventude', from: 18, range: '18 a 29 anos' },
  { id: 'adulto', name: 'Vida adulta', from: 30, range: '30 a 59 anos' },
  { id: 'maturidade', name: 'Maturidade', from: 60, range: 'a partir dos 60' },
]);

/** Emoções. `valence` vai de -1 (difícil) a 1 (luminosa) e alimenta o Mapa Emocional. */
export const EMOTIONS = Object.freeze([
  { id: 'alegria', name: 'Alegria', valence: 1 },
  { id: 'amor', name: 'Amor', valence: 1 },
  { id: 'gratidao', name: 'Gratidão', valence: 0.9 },
  { id: 'orgulho', name: 'Orgulho', valence: 0.8 },
  { id: 'esperanca', name: 'Esperança', valence: 0.7 },
  { id: 'admiracao', name: 'Admiração', valence: 0.7 },
  { id: 'coragem', name: 'Coragem', valence: 0.6 },
  { id: 'serenidade', name: 'Serenidade', valence: 0.6 },
  { id: 'surpresa', name: 'Surpresa', valence: 0.3 },
  { id: 'saudade', name: 'Saudade', valence: -0.2 },
  { id: 'melancolia', name: 'Melancolia', valence: -0.4 },
  { id: 'medo', name: 'Medo', valence: -0.7 },
  { id: 'culpa', name: 'Culpa', valence: -0.7 },
  { id: 'raiva', name: 'Raiva', valence: -0.8 },
  { id: 'solidao', name: 'Solidão', valence: -0.8 },
  { id: 'tristeza', name: 'Tristeza', valence: -0.9 },
]);

/** Perguntas-gatilho por etapa. @type {Record<StageId, string[]>} */
export const QUESTIONS = Object.freeze({
  infantil: [
    'Qual é a primeira coisa de que te lembras?',
    'A que cheirava a casa onde cresceste?',
    'Quem te contava histórias, e que história pedias outra vez?',
    'Qual foi o brinquedo que mais te custou perder?',
    'Que lugar parecia enorme quando eras criança?',
    'O que fazias quando os adultos não estavam a ver?',
    'Que comida te leva imediatamente de volta à infância?',
    'De que tinhas medo, e quem te ajudava a perdê-lo?',
  ],
  adolescente: [
    'Quem era a tua melhor companhia, e o que faziam juntos?',
    'Que música tocava quando te apaixonaste pela primeira vez?',
    'Que professor ou professora mudou alguma coisa em ti?',
    'Qual foi a primeira grande injustiça que sentiste?',
    'O que querias ser, e quem duvidou de ti?',
    'Que discussão em casa ainda recordas?',
    'Quando sentiste, pela primeira vez, que já não eras criança?',
    'Que segredo guardavas nessa altura?',
  ],
  juventude: [
    'Como foi o primeiro dia do teu primeiro trabalho?',
    'Que decisão tomaste sem saber se estavas certo?',
    'Que viagem te mudou?',
    'Quem conheceste nessa altura e ainda está contigo?',
    'O que compraste com o teu primeiro dinheiro?',
    'Que erro te ensinou mais do que um acerto?',
    'Como era a primeira casa a que chamaste tua?',
    'De que tiveste de abrir mão para seguir em frente?',
  ],
  adulto: [
    'Que dia comum gostarias de voltar a viver?',
    'O que aprendeste sobre o amor que ninguém te tinha dito?',
    'Qual foi o momento mais difícil, e quem ficou ao teu lado?',
    'Que trabalho ou obra te deu mais orgulho?',
    'Quando mudaste de ideias sobre algo importante?',
    'Que tradição da tua família quiseste manter, e qual quiseste quebrar?',
    'De quem te despediste cedo demais?',
    'O que fizeste por alguém que essa pessoa talvez nunca soube?',
  ],
  maturidade: [
    'O que sabes hoje que gostarias de ter sabido aos vinte anos?',
    'Que gesto simples te dá alegria agora?',
    'O que queres que os mais novos saibam sobre ti?',
    'Que perdão deste, ou recebeste, que te aliviou?',
    'De que tens mais orgulho quando olhas para trás?',
    'Que objeto teu devia ficar na família, e porquê?',
    'O que ainda te falta fazer?',
    'Como gostarias de ser lembrado?',
  ],
});

/**
 * Rotas da aplicação. `group` decide em que bloco do índice aparecem.
 */
export const ROUTES = Object.freeze([
  { id: 'inicio', label: 'Início', group: 'livro' },
  { id: 'linha-do-tempo', label: 'Linha do tempo', group: 'livro' },
  { id: 'pergunta', label: 'Perguntas', group: 'livro' },
  { id: 'mapa', label: 'Mapa emocional', group: 'livro' },
  { id: 'conversa', label: 'Conversa', group: 'livro' },
  { id: 'livro', label: 'O Livro', group: 'livro' },
  { id: 'biblioteca', label: 'Biblioteca', group: 'livro' },
  { id: 'busca', label: 'Busca', group: 'livro' },
  { id: 'pessoas', label: 'Pessoas', group: 'arquivo' },
  { id: 'bens', label: 'Bens materiais', group: 'arquivo' },
  { id: 'audio', label: 'Áudio', group: 'arquivo' },
  { id: 'colaboracao', label: 'Colaboração', group: 'arquivo' },
  { id: 'ethical-will', label: 'Ethical Will', group: 'arquivo' },
  { id: 'vida-digital', label: 'Vida digital', group: 'arquivo' },
  { id: 'estudio', label: 'Estúdio', group: 'arquivo' },
  { id: 'licenca', label: 'Licença', group: 'arquivo' },
  { id: 'dados', label: 'Os meus dados', group: 'conta' },
  { id: 'admin', label: 'Administração', group: 'conta' },
]);

/** Tipos de envelope selado. */
export const SEAL_KINDS = Object.freeze({
  'ethical-will': 'Ethical Will',
  'time-capsule': 'Cápsula do tempo',
});

export const MARITAL = Object.freeze([
  'Solteiro(a)',
  'Casado(a)',
  'União de facto',
  'Divorciado(a)',
  'Viúvo(a)',
  'Prefiro não dizer',
]);

export const PERSON_STATUS = Object.freeze({
  vivo: 'Viva',
  falecido: 'Falecida',
  'recem-nascido': 'Recém-nascida',
});

export const BEM_CATEGORIES = Object.freeze({
  tecnologia: 'Tecnologia',
  automóvel: 'Automóvel',
  casa: 'Casa',
  viagem: 'Viagem',
  outros: 'Outros',
});

export const BEM_STATUS = Object.freeze({
  em_uso: 'Em uso',
  guardado: 'Guardado',
  dado: 'Dado a alguém',
  descartado: 'Descartado',
});

export const VIDA_BLOCOS = Object.freeze([
  {
    id: 'redes',
    name: 'Redes sociais',
    what: 'Perfis públicos, publicações e comentários com o teu nome.',
  },
  {
    id: 'meios',
    name: 'Meios de comunicação',
    what: 'Jornais, rádio, televisão e blogues que te mencionem.',
  },
  {
    id: 'registros',
    name: 'Registos públicos',
    what: 'Diários oficiais, concursos, associações e atas.',
  },
  {
    id: 'profissional',
    name: 'Vida profissional',
    what: 'Empresas, currículos, publicações e prémios.',
  },
  { id: 'local', name: 'Vida local', what: 'Escola, bairro, clubes, igreja e eventos da terra.' },
  { id: 'imagens', name: 'Imagens', what: 'Fotografias e vídeos públicos em que apareças.' },
  {
    id: 'online',
    name: 'Presença online',
    what: 'Sites, fóruns e contas antigas que ainda existam.',
  },
]);

export const VIDA_STATUS = Object.freeze({
  verdadeiro: 'Verdadeiro',
  especulacao: 'Especulação',
  falso: 'Falso',
});

/** Tipos de achado da pesquisa automática da Vida Digital (contrato §12). */
export const VIDA_TIPOS = Object.freeze([
  { id: 'perfil', name: 'Perfis e redes sociais' },
  { id: 'noticia', name: 'Notícias' },
  { id: 'publicacao', name: 'Publicações e entrevistas' },
  { id: 'imagem', name: 'Fotografias' },
]);

/** Paletas da ilustração local do Estúdio. */
export const MOOD_PALETTES = Object.freeze({
  alegria: {
    name: 'Alegria',
    sky: ['#fbe3a6', '#f3b562'],
    land: ['#c8843a', '#8d5524'],
    sun: '#fff6dc',
  },
  melancolia: {
    name: 'Melancolia',
    sky: ['#c3ced6', '#7f93a3'],
    land: ['#4e6373', '#2c3b47'],
    sun: '#eef2f4',
  },
  admiracao: {
    name: 'Admiração',
    sky: ['#e9d3dd', '#b37a97'],
    land: ['#74435f', '#43233a'],
    sun: '#fff1f6',
  },
  esperanca: {
    name: 'Esperança',
    sky: ['#dcebd2', '#94bd96'],
    land: ['#4c7a5c', '#1e3a2e'],
    sun: '#fffbe6',
  },
});

/** @param {string} id */
export const stageById = (id) => STAGES.find((s) => s.id === id) || null;
/** @param {string} id */
export const emotionById = (id) => EMOTIONS.find((e) => e.id === id) || null;
