// Pacotes, agora por funcionalidades (§15.9). O espaço deixou de ser o diferencial:
// o que separa os pacotes é o que cada um deixa fazer, e o que custa dinheiro de fora
// (pesquisas, IA, voz, ilustrações, emails) tem um limite por mês.
//
// Preços em centavos de kwanza. O mensal é o anual a dividir por doze, mais 10%.
// Fonte única: a base copia estes valores ao arrancar e o painel pode ajustá-los depois.

/** O que cada limite quer dizer, para o site e para o painel. */
export const FUNCIONALIDADES = Object.freeze({
  dispositivos: 'Dispositivos ligados à mesma conta',
  armazenamentoGb: 'Espaço de sincronização',
  pesquisasVida: 'Pesquisas da Vida Digital por mês',
  livrosIa: 'Livros escritos com IA por mês',
  ilustracoes: 'Ilustrações por mês',
  vozMinutos: 'Minutos de voz para texto por mês',
  conversaMensagens: 'Mensagens na conversa de acompanhamento por mês',
  seguimentos: 'Pedidos de perguntas de seguimento por mês',
  importacoes: 'Importações de memórias por mês (cada pedaço de texto conta uma)',
  linksColaboracao: 'Links de colaboração ativos',
  cartasEmail: 'Cartas do Ethical Will entregues por email por mês',
});

/** O que cada pacote inclui ou não inclui (o resto é igual em todos). */
export const FUNCIONALIDADES_SEMPRE = Object.freeze([
  'O livro, a linha do tempo, o mapa e a busca',
  'Pessoas e bens, com fotografias',
  'Impressão e exportação do livro (PDF e HTML)',
  'Ethical Will e cápsula do tempo (no dispositivo)',
  'Colaboração por link, com aprovação',
]);

export const PLANOS = Object.freeze([
  {
    id: 'pkg_essencial',
    nome: 'Essencial',
    ordem: 1,
    gb: 1,
    precoAnualCentavos: 30000000,
    precoMensalCentavos: 2750000,
    descricao: 'O livro, para guardar o que já viveste e deixá-lo à família.',
    inclui: {
      vidaDigital: false,
      livrosIa: false,
      ilustracao: false,
      colaboracaoRemota: true,
      ethicalWillEmail: true,
      voz: true,
      conversa: true,
    },
    limites: {
      dispositivos: 1,
      armazenamentoGb: 1,
      pesquisasVida: 0,
      livrosIa: 0,
      ilustracoes: 0,
      vozMinutos: 15,
      conversaMensagens: 30,
      seguimentos: 40,
      importacoes: 20,
      linksColaboracao: 3,
      cartasEmail: 1,
    },
  },
  {
    id: 'pkg_familia',
    nome: 'Família',
    ordem: 2,
    gb: 5,
    precoAnualCentavos: 75000000,
    precoMensalCentavos: 6875000,
    descricao: 'Para quem escreve a sério e chama a família: pesquisa, voz e ilustrações.',
    inclui: {
      vidaDigital: true,
      livrosIa: true,
      ilustracao: true,
      colaboracaoRemota: true,
      ethicalWillEmail: true,
      voz: true,
      conversa: true,
    },
    limites: {
      dispositivos: 3,
      armazenamentoGb: 5,
      pesquisasVida: 10,
      livrosIa: 1,
      ilustracoes: 10,
      vozMinutos: 60,
      conversaMensagens: 200,
      seguimentos: 150,
      importacoes: 100,
      linksColaboracao: 10,
      cartasEmail: 5,
    },
  },
  {
    id: 'pkg_arquivo',
    nome: 'Arquivo',
    ordem: 3,
    gb: 20,
    precoAnualCentavos: 120000000,
    precoMensalCentavos: 11000000,
    descricao: 'Tudo o que o sistema sabe fazer, com espaço para uma vida inteira.',
    inclui: {
      vidaDigital: true,
      livrosIa: true,
      ilustracao: true,
      colaboracaoRemota: true,
      ethicalWillEmail: true,
      voz: true,
      conversa: true,
    },
    limites: {
      dispositivos: 5,
      armazenamentoGb: 20,
      pesquisasVida: 50,
      livrosIa: 4,
      ilustracoes: 40,
      vozMinutos: 300,
      conversaMensagens: 2000,
      seguimentos: 500,
      importacoes: 300,
      linksColaboracao: 50,
      cartasEmail: 20,
    },
  },
]);

export const planoPorId = (id) => PLANOS.find((p) => p.id === id) || null;

/** Ciclos de pagamento: anual (o preço da tabela) e mensal (anual/12 + 10%). */
export const CICLOS = Object.freeze(['anual', 'mensal']);

export function precoDoCiclo(plano, ciclo) {
  if (!plano) return 0;
  return ciclo === 'mensal' ? plano.precoMensalCentavos : plano.precoAnualCentavos;
}

/** Junta o que está na base com o que este módulo define (a base pode ter sido ajustada). */
export function planoDaBase(row) {
  if (!row) return null;
  const definido = planoPorId(row.id);
  const lerJson = (texto, alternativa) => {
    try {
      return texto ? JSON.parse(texto) : alternativa;
    } catch {
      return alternativa;
    }
  };
  return {
    id: row.id,
    nome: row.nome,
    descricao: row.descricao || (definido && definido.descricao) || '',
    ordem: row.ordem,
    gb: row.gb,
    precoAnualCentavos: row.preco_anual_centavos ?? (definido ? definido.precoAnualCentavos : 0),
    precoMensalCentavos: row.preco_mensal_centavos ?? (definido ? definido.precoMensalCentavos : 0),
    moeda: row.moeda,
    inclui: lerJson(row.inclui_json, definido ? definido.inclui : {}),
    limites: lerJson(row.limites_json, definido ? definido.limites : {}),
  };
}
