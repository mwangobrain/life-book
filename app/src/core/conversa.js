/**
 * Conversa segura (§17): falar do que custa, num envelope que só abre com a palavra-passe.
 *
 * O texto em claro nunca é gravado: o registo guardado é só o envelope (PBKDF2 + AES-GCM),
 * como o Ethical Will. As mensagens seguem para o servidor a cada resposta — o servidor
 * não as guarda — porque o acompanhante é o Gemini; sem conta ligada não há conversa.
 */
import { sealText, openText } from './crypto.js';
import { uid } from './text.js';

/** A palavra-passe do envelope. */
export const MIN_PASSWORD = 8;

/** Uma mensagem; o servidor aplica o mesmo limite (§17). */
export const MAX_TEXTO = 4000;

/** Quantas mensagens cabem numa conversa: acima disto começa-se outra. */
export const MAX_MENSAGENS = 60;

/** O que a conversa é — e não é. Fica à vista antes de se começar. */
export const AVISO =
  'Não é terapia e não substitui um psicólogo: é um acompanhante que escuta e ajuda a pôr em palavras.';

/** Para quando aparecem sinais de risco, na app e não à espera do modelo. */
export const APOIO = Object.freeze({
  titulo: 'Se estás a pensar em fazer-te mal, não fiques só.',
  linhas: Object.freeze([
    ['Angola — emergência nacional', '111'],
    ['Angola — ambulância', '112'],
    ['Angola — bombeiros', '115'],
    ['Hospital Psiquiátrico de Luanda', '+244 222 335 870'],
  ]),
  resto:
    'Se estiveres noutro país, liga o número de emergência local. Fala agora com uma pessoa de confiança e, se puderes, vai a uma urgência.',
});

/**
 * Frases que pedem apoio imediato. A deteção é local, para não depender do que o
 * modelo devolve; o falso positivo só mostra um bloco de ajuda, nunca bloqueia nada.
 */
const SINAIS_DE_RISCO = Object.freeze([
  'quero morrer',
  'queria morrer',
  'prefiro morrer',
  'prefiro estar morto',
  'desaparecer para sempre',
  'não quero viver',
  'nao quero viver',
  'não quero mais viver',
  'não vale a pena viver',
  'nao vale a pena viver',
  'acabar com a minha vida',
  'matar-me',
  'matarme',
  'me matar',
  'suic',
  'fazer-me mal',
  'fazerme mal',
  'magoar-me',
  'cortar-me',
  'ferir-me',
  'autoles',
]);

/** @returns {boolean} se o texto pede apoio imediato. */
export function riscoNaMensagem(texto) {
  const t = String(texto || '').toLowerCase();
  return SINAIS_DE_RISCO.some((sinal) => t.includes(sinal));
}

/** A conversa já mostrou algum sinal de risco? */
export const conversaEmRisco = (mensagens = []) =>
  mensagens.some((m) => m.papel === 'utilizador' && riscoNaMensagem(m.texto));

/** Tudo o que se lê por fora fica ligado à cifra: alterá-lo impede a abertura. */
const bindingOf = (conversa) =>
  JSON.stringify(['livro-vivo/conversa/1', conversa.id, conversa.createdAt]);

/** Conversa nova, vazia. */
export function novaConversa(now = new Date()) {
  return { id: uid('cv'), createdAt: now.toISOString(), mensagens: [] };
}

/** Junta uma mensagem. `papel` é 'utilizador' ou 'acompanhante'. */
export function acrescentar(conversa, papel, texto, now = new Date()) {
  const limpo = String(texto || '').trim();
  if (!limpo) throw new Error('Escreve alguma coisa antes de enviar.');
  return {
    ...conversa,
    mensagens: [...conversa.mensagens, { papel, texto: limpo, em: now.toISOString() }],
  };
}

/** O que se envia ao servidor: só papel e texto, nada de datas. */
export const paraEnviar = (conversa) =>
  conversa.mensagens.map(({ papel, texto }) => ({ papel, texto }));

/** O que se mostra fora do envelope: contagem e datas, nunca conteúdo. */
export function resumo(row) {
  return {
    id: row.id,
    createdAt: row.createdAt,
    lastAt: row.lastAt || row.createdAt,
    count: row.count || 0,
  };
}

/**
 * Sela a conversa e devolve o registo a gravar (sem texto em claro).
 * @param {{id: string, createdAt: string, mensagens: object[]}} conversa
 * @param {string} password
 */
export async function selarConversa(conversa, password, now = new Date(), iterations) {
  if (!String(password || '').length) throw new Error('Falta a palavra-passe da conversa.');
  const mensagens = conversa.mensagens || [];
  const envelope = await sealText(
    JSON.stringify(mensagens),
    password,
    bindingOf(conversa),
    iterations,
  );
  const ultima = mensagens[mensagens.length - 1];
  return {
    id: conversa.id,
    updatedAt: now.toISOString(),
    createdAt: conversa.createdAt,
    lastAt: ultima ? ultima.em : conversa.createdAt,
    count: mensagens.length,
    envelope,
  };
}

/** Abre uma conversa guardada, ou lança WrongPasswordError. */
export async function abrirConversa(row, password) {
  const texto = await openText(row.envelope, password, bindingOf(row));
  let mensagens;
  try {
    mensagens = JSON.parse(texto);
  } catch {
    throw new Error('A conversa guardada não se consegue ler.');
  }
  if (!Array.isArray(mensagens)) throw new Error('A conversa guardada não se consegue ler.');
  return { id: row.id, createdAt: row.createdAt, mensagens };
}
