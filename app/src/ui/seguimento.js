/**
 * Perguntas de seguimento (§21): depois de a pessoa contar uma memória, a IA devolve
 * duas ou três perguntas sobre o que ela acabou de dizer. Nada disto é gravado com a
 * memória — as perguntas são só uma ajuda para lembrar mais. Sem conta ligada, sem
 * ligação ou sem a chave no servidor, diz-se o que falta e o campo continua a funcionar.
 */
import { h } from './dom.js';
import { ApiError, NetworkError } from '../services/api.js';

/** O que dizer conforme o que o servidor respondeu. */
export function explicarErroDeSeguimento(error) {
  if (error instanceof ApiError) {
    if (error.code === 'follow_up_unavailable') {
      return 'As perguntas automáticas ainda não estão configuradas no servidor. Podes continuar a escrever.';
    }
    if (error.code === 'validation_error') {
      return 'Conta um pouco mais — a partir de duas ou três frases já consigo ajudar.';
    }
    if (error.code === 'plan_limit') {
      return error.message || 'Chegaste ao limite de perguntas do teu pacote este mês.';
    }
    if (error.code === 'provider_timeout' || error.code === 'provider_error') {
      return 'Não consegui pensar em perguntas agora. Tenta outra vez daqui a pouco.';
    }
    if (error.status === 429) {
      return 'Já foram muitos pedidos seguidos. Espera uns minutos e tenta outra vez.';
    }
    if (error.status === 401) {
      return 'A sessão no servidor terminou. Entra outra vez em Os meus dados → Sincronização.';
    }
    return error.message || 'Não consegui sugerir perguntas agora.';
  }
  if (error instanceof NetworkError) {
    return 'Não consegui falar com o servidor. Continuas a poder escrever à mão.';
  }
  return (error && error.message) || 'Não consegui sugerir perguntas agora.';
}

/**
 * @param {object} options
 * @param {() => object|null} options.api cliente da API (null sem conta ligada)
 * @param {() => {texto: string, titulo?: string, etapa?: string, pergunta?: string}} options.contexto
 */
export function followUpPanel({ api, contexto }) {
  let pedido = 0;
  let aPedir = false;
  const abrir = h(
    'button.btn.small',
    { type: 'button', onclick: () => pedir() },
    'Ajuda-me a lembrar mais',
  );
  const repetir = h(
    'button.btn.small',
    { type: 'button', onclick: () => pedir() },
    'Outras perguntas',
  );
  const estado = h('p.hint.seguimento-estado', { 'aria-live': 'polite' });
  const lista = h('ol.perguntas-seguimento');
  const caixa = h(
    'section.seguimento',
    { hidden: true },
    h('h3', {}, 'Para ires mais fundo'),
    lista,
    estado,
    h('div.actions', {}, repetir),
  );

  function mostrar(mensagem) {
    estado.textContent = mensagem;
    caixa.hidden = false;
  }

  async function pedir() {
    if (aPedir) return;
    const cliente = typeof api === 'function' ? api() : null;
    const { texto, titulo, etapa, pergunta } = contexto() || {};
    if (!cliente) {
      mostrar('Liga a conta em Os meus dados para receberes perguntas de ajuda.');
      return;
    }
    if (!String(texto || '').trim()) {
      mostrar('Escreve ou dita a memória primeiro — as perguntas nascem do que contares.');
      return;
    }
    const meu = (pedido += 1);
    aPedir = true;
    abrir.disabled = true;
    repetir.disabled = true;
    mostrar('À procura de perguntas…');
    try {
      const { perguntas } = await cliente.followUps({
        texto: String(texto).trim(),
        titulo: titulo || '',
        etapa: etapa || '',
        pergunta: pergunta || '',
      });
      if (meu !== pedido) return; // chegou tarde: já houve outro pedido
      if (!perguntas || !perguntas.length) {
        lista.replaceChildren();
        mostrar('Não encontrei mais nada para perguntar sobre isto. Podes guardar a memória.');
        return;
      }
      lista.replaceChildren(...perguntas.map((q) => h('li', {}, q)));
      mostrar('Responde a uma delas no mesmo campo, se quiseres.');
    } catch (error) {
      if (meu !== pedido) return;
      lista.replaceChildren();
      mostrar(explicarErroDeSeguimento(error));
    } finally {
      aPedir = false;
      abrir.disabled = false;
      repetir.disabled = false;
    }
  }

  return {
    node: h(
      'div.seguimento-bloco',
      {},
      h('p.hint', {}, 'Queres que a IA te faça perguntas sobre o que contaste?'),
      h('div.actions', {}, abrir),
      caixa,
    ),
    pedir,
    limpar() {
      pedido += 1;
      aPedir = false;
      lista.replaceChildren();
      estado.textContent = '';
      caixa.hidden = true;
      abrir.disabled = false;
      repetir.disabled = false;
    },
  };
}
