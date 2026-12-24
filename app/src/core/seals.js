/** Envelopes selados (Ethical Will e Cápsula do tempo). O texto em claro nunca é guardado. */
import { sealText, openText } from './crypto.js';
import { today } from './dates.js';
import { uid } from './text.js';

export const MIN_ENVELOPE_PASSWORD = 8;

/** Tudo o que se lê por fora fica ligado à cifra: alterá-lo impede a abertura. */
const bindingOf = (s) =>
  JSON.stringify(['livro-vivo/seal/1', s.kind, s.recipient, s.openDate, s.sealedAt, s.sealedBy]);

/**
 * Sela uma mensagem.
 * @param {{kind: string, recipient: string, openDate?: string, content: string, password: string, sealedBy: string}} input
 * @returns {Promise<object>} registo a guardar, sem conteúdo em claro nem palavra-passe
 */
export async function sealMessage(input, now = new Date(), iterations = undefined) {
  if (!input.content.trim()) throw new Error('Escreve a mensagem antes de selar.');
  if (!input.recipient.trim()) throw new Error('Indica a quem se destina.');
  if (input.password.length < MIN_ENVELOPE_PASSWORD) {
    throw new Error(`A palavra-passe precisa de pelo menos ${MIN_ENVELOPE_PASSWORD} caracteres.`);
  }
  const seal = {
    id: uid('s'),
    kind: input.kind,
    recipient: input.recipient.trim(),
    openDate: input.openDate || '',
    sealedAt: now.toISOString(),
    sealedBy: input.sealedBy,
  };
  const envelope = await sealText(input.content, input.password, bindingOf(seal), iterations);
  return { ...seal, envelope };
}

/** Devolve o texto, ou lança WrongPasswordError. */
export const openSeal = (seal, password) => openText(seal.envelope, password, bindingOf(seal));

/** A data ainda não chegou? É um pedido do autor, não um bloqueio criptográfico. */
export const isBeforeOpenDate = (seal, now = new Date()) =>
  Boolean(seal.openDate) && today(now) < seal.openDate;
