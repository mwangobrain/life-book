/** Licença: códigos assinados (contrato §5), demonstração e estado a mostrar. */
import { fromBase64 } from './crypto.js';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** Dias em que um resultado do servidor continua válido sem rede (contrato §5.2). */
export const OFFLINE_DAYS = 30;

/** Código `LV-XXXX-XXXX-XXXX`, sem caracteres que se confundem (I, O, 0, 1). */
export function generateDemoCode() {
  const chars = Array.from(
    crypto.getRandomValues(new Uint8Array(12)),
    (b) => ALPHABET[b % ALPHABET.length],
  ).join('');
  return `LV-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8)}`;
}

/** Retira espaços e quebras de linha. Os códigos assinados distinguem maiúsculas. */
export function normalizeCode(code) {
  const clean = String(code || '').replace(/\s+/g, '');
  return /^LV-/i.test(clean) ? clean.toUpperCase() : clean;
}

/** 'demo' (LV-…), 'signed' (LV2.…) ou null. */
export function codeType(code) {
  const c = normalizeCode(code);
  if (/^LV(-[A-Z0-9]{4}){3}$/.test(c)) return 'demo';
  if (c.length <= 1024 && /^LV2\.[\w-]+\.[\w-]+$/.test(c)) return 'signed';
  return null;
}

const fromBase64Url = (text) => fromBase64(text.replace(/-/g, '+').replace(/_/g, '/'));

/**
 * Confirma a assinatura Ed25519 e lê o conteúdo do código.
 * @param {string} code
 * @param {string} publicKey 32 bytes em Base64
 * @returns {Promise<{id: string, plan: string, exp: number|null}|null>} null se não for autêntico
 */
export async function readSignedCode(code, publicKey) {
  if (codeType(code) !== 'signed') return null;
  let key;
  try {
    key = await crypto.subtle.importKey('raw', fromBase64(publicKey), 'Ed25519', false, ['verify']);
  } catch (error) {
    if (error.name === 'NotSupportedError') {
      throw new Error('Este browser é antigo e não confirma licenças. Atualiza-o e tenta de novo.');
    }
    throw new Error('A chave pública das licenças não é válida.');
  }
  try {
    const [prefix, payload, signature] = normalizeCode(code).split('.');
    const signed = new TextEncoder().encode(`${prefix}.${payload}`);
    if (!(await crypto.subtle.verify('Ed25519', key, fromBase64Url(signature), signed)))
      return null;
    const data = JSON.parse(new TextDecoder().decode(fromBase64Url(payload)));
    return data.v === 1 ? data : null;
  } catch {
    return null;
  }
}

/**
 * Estado a mostrar. 'verified' exige um resultado do servidor para este dispositivo;
 * a aplicação nunca o fabrica. 'signed' é um código autêntico ainda por ativar.
 * @returns {'pendente'|'demo'|'signed'|'verified'|'stale'|'expired'|'invalid'}
 */
export function licenceState(licence, machineId, now = new Date()) {
  if (!licence) return 'pendente';
  if (licence.machineId !== machineId) return 'invalid';
  if (licence.status === 'demo') return 'demo';
  if (!['verified', 'signed'].includes(licence.status)) return 'invalid';
  if (licence.expiresAt && Date.parse(licence.expiresAt) <= now.getTime()) return 'expired';
  if (licence.status === 'signed') return 'signed';
  const age = now.getTime() - Date.parse(licence.verifiedAt);
  return age <= OFFLINE_DAYS * 86400000 ? 'verified' : 'stale';
}
