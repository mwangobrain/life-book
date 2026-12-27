/**
 * Cifra e palavras-passe, só com Web Crypto.
 * Envelope: PBKDF2-SHA-256 deriva a chave; AES-GCM cifra e autentica. A etiqueta GCM
 * já prova se a palavra-passe está certa, por isso não se guarda nenhum hash dela.
 *
 * Separação de domínios: o sal da autenticação e o dos envelopes levam um prefixo próprio,
 * e a sincronização usa outra frase-passe. A mesma palavra-passe nunca dá a mesma chave.
 */
import { toHex } from './text.js';

/** Custo recomendado pela OWASP para PBKDF2-HMAC-SHA-256. */
export const ITERATIONS = 600000;
/** Limite para um ficheiro adulterado não poder bloquear a aplicação. */
const MAX_ITERATIONS = 5000000;

/** Custo fixado pelo contrato da API para a chave de sincronização. */
export const SYNC_ITERATIONS = 310000;
/** @enum {string} */
export const DOMAIN = Object.freeze({
  auth: 'livro-vivo/auth/v1',
  envelope: 'livro-vivo/envelope/v1',
});

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Palavra-passe errada ou conteúdo adulterado: a cifra não distingue os dois casos. */
export class WrongPasswordError extends Error {
  constructor() {
    super('Palavra-passe errada ou conteúdo alterado.');
    this.name = 'WrongPasswordError';
  }
}

export const randomBytes = (n) => crypto.getRandomValues(new Uint8Array(n));

/** @param {Uint8Array} bytes */
export function toBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

export function fromBase64(text) {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Sal efetivo: prefixo do domínio + sal aleatório. */
function domainSalt(domain, salt) {
  const label = encoder.encode(`${domain}|`);
  const out = new Uint8Array(label.length + salt.length);
  out.set(label);
  out.set(salt, label.length);
  return out;
}

const importPassword = (password, usage) =>
  crypto.subtle.importKey('raw', encoder.encode(password.normalize('NFKC')), 'PBKDF2', false, [
    usage,
  ]);

/** Deriva uma chave AES-GCM de 256 bits, não exportável. */
export async function deriveKey(password, salt, iterations = ITERATIONS) {
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    await importPassword(password, 'deriveKey'),
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** Cifra com uma chave já derivada. `aad` fica legível, mas não pode ser alterado. */
export async function encryptWithKey(key, bytes, aad = '') {
  const iv = randomBytes(12);
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(aad) },
    key,
    bytes,
  );
  return { iv, ct: new Uint8Array(ct) };
}

export async function decryptWithKey(key, iv, ct, aad = '') {
  try {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: encoder.encode(aad) },
      key,
      ct,
    );
    return new Uint8Array(plain);
  } catch {
    throw new WrongPasswordError();
  }
}

/**
 * @typedef {object} Envelope
 * @property {1} v
 * @property {string} alg
 * @property {number} iterations
 * @property {string} salt base64
 * @property {string} iv base64
 * @property {string} ct base64
 */

/** Fecha um texto num envelope. @returns {Promise<Envelope>} */
export async function sealText(text, password, aad = '', iterations = ITERATIONS) {
  const salt = randomBytes(16);
  const key = await deriveKey(password, domainSalt(DOMAIN.envelope, salt), iterations);
  const { iv, ct } = await encryptWithKey(key, encoder.encode(text), aad);
  return {
    v: 1,
    alg: 'PBKDF2-SHA256/AES-256-GCM',
    iterations,
    salt: toBase64(salt),
    iv: toBase64(iv),
    ct: toBase64(ct),
  };
}

/** Fecha um ficheiro (vídeo, imagem) num envelope, com o mesmo formato do texto. */
export async function sealBytes(bytes, password, aad = '', iterations = ITERATIONS) {
  const salt = randomBytes(16);
  const key = await deriveKey(password, domainSalt(DOMAIN.envelope, salt), iterations);
  const { iv, ct } = await encryptWithKey(key, bytes, aad);
  return {
    v: 1,
    alg: 'PBKDF2-SHA256/AES-256-GCM',
    iterations,
    salt: toBase64(salt),
    iv: toBase64(iv),
    ct: toBase64(ct),
  };
}

/** Abre um envelope de bytes, ou lança WrongPasswordError. */
export async function openBytes(envelope, password, aad = '') {
  const { v, iterations } = envelope || {};
  if (v !== 1 || !Number.isInteger(iterations) || iterations < 1 || iterations > MAX_ITERATIONS) {
    throw new Error('Formato de envelope desconhecido.');
  }
  const salt = domainSalt(DOMAIN.envelope, fromBase64(envelope.salt));
  const key = await deriveKey(password, salt, iterations);
  return decryptWithKey(key, fromBase64(envelope.iv), fromBase64(envelope.ct), aad);
}

/** Abre um envelope, ou lança WrongPasswordError. */
export async function openText(envelope, password, aad = '') {
  const { v, iterations } = envelope || {};
  if (v !== 1 || !Number.isInteger(iterations) || iterations < 1 || iterations > MAX_ITERATIONS) {
    throw new Error('Formato de envelope desconhecido.');
  }
  const salt = domainSalt(DOMAIN.envelope, fromBase64(envelope.salt));
  const key = await deriveKey(password, salt, iterations);
  return decoder.decode(
    await decryptWithKey(key, fromBase64(envelope.iv), fromBase64(envelope.ct), aad),
  );
}

async function pbkdf2Hex(password, saltHex, iterations) {
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: domainSalt(DOMAIN.auth, fromHex(saltHex)),
      iterations,
    },
    await importPassword(password, 'deriveBits'),
    256,
  );
  return toHex(new Uint8Array(bits));
}

function fromHex(hex) {
  return new Uint8Array((hex.match(/../g) || []).map((b) => parseInt(b, 16)));
}

/** Campos de autenticação local a guardar no perfil. */
export async function createPasswordRecord(password, iterations = ITERATIONS) {
  const passwordSalt = toHex(randomBytes(16));
  return {
    passwordAlgo: 'pbkdf2-sha256',
    passwordIterations: iterations,
    passwordSalt,
    passwordHash: await pbkdf2Hex(password, passwordSalt, iterations),
  };
}

/**
 * Confirma a palavra-passe do perfil. Perfis da v1 usavam SHA-256(palavra-passe + sal);
 * como a ordem exata não está documentada, aceitam-se as combinações plausíveis.
 * @returns {Promise<{ok: boolean, needsUpgrade: boolean}>}
 */
export async function verifyPassword(password, profile) {
  if (profile.passwordAlgo === 'pbkdf2-sha256') {
    const hash = await pbkdf2Hex(password, profile.passwordSalt, profile.passwordIterations);
    return { ok: hash === profile.passwordHash, needsUpgrade: false };
  }
  const salt = profile.passwordSalt || '';
  const joined = [salt + password, password + salt, `${salt}:${password}`, `${password}:${salt}`];
  const candidates = joined.map((text) => encoder.encode(text));
  const raw = [fromHex(salt), encoder.encode(password)];
  candidates.push(new Uint8Array([...raw[0], ...raw[1]]), new Uint8Array([...raw[1], ...raw[0]]));
  for (const bytes of candidates) {
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    if (toHex(new Uint8Array(digest)) === profile.passwordHash)
      return { ok: true, needsUpgrade: true };
  }
  return { ok: false, needsUpgrade: false };
}

/** SHA-256 em hexadecimal. @param {BufferSource} bytes */
export async function sha256Hex(bytes) {
  return toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
}
