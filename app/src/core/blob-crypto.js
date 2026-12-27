/**
 * Cifra de ficheiros (§28): fotografias, áudios e vídeos saem do dispositivo cifrados.
 *
 * O envelope é um contentor simples — uma cabeça com o IV de cada parte e, a seguir,
 * as partes já cifradas. Divide-se em blocos de 4 MB para não carregar um vídeo inteiro
 * na memória de uma vez e para o envio poder ser retomado bloco a bloco.
 *
 * A chave é a da sincronização: existe só neste dispositivo e o browser não a deixa sair.
 */
import { encryptWithKey, decryptWithKey, toBase64, fromBase64 } from './crypto.js';

const MAGIC = new Uint8Array([0x4c, 0x56, 0x42, 0x31]); // «LVB1»
export const BLOCO = 4 * 1024 * 1024;

const cabecaDe = (bytes) => {
  if (!bytes || bytes.length < 8) throw new Error('Ficheiro cifrado inválido.');
  for (let i = 0; i < 4; i += 1) {
    if (bytes[i] !== MAGIC[i]) throw new Error('Ficheiro cifrado inválido.');
  }
  const tamanho = new DataView(bytes.buffer, bytes.byteOffset + 4, 4).getUint32(0, true);
  if (!tamanho || tamanho > bytes.length - 8) throw new Error('Ficheiro cifrado inválido.');
  const cabeca = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + tamanho)));
  return { cabeca, inicio: 8 + tamanho };
};

/**
 * @param {Uint8Array} bytes
 * @param {CryptoKey} key chave da sincronização
 * @param {string} id identificador do ficheiro (entra no aad de cada bloco)
 * @returns {Promise<Uint8Array>} contentor cifrado
 */
export async function cifrarFicheiro(bytes, key, id) {
  if (!(bytes instanceof Uint8Array)) throw new Error('Só se cifram bytes.');
  const partes = [];
  for (let i = 0; i < bytes.length; i += BLOCO) {
    const bloco = bytes.subarray(i, Math.min(i + BLOCO, bytes.length));
    const { iv, ct } = await encryptWithKey(key, bloco, `blob:${id}:${partes.length}`);
    partes.push({ iv: toBase64(iv), ct, len: ct.length });
  }
  const cabeca = {
    v: 1,
    alg: 'AES-256-GCM',
    bloco: BLOCO,
    partes: partes.map((p) => ({ iv: p.iv, len: p.len })),
  };
  const texto = new TextEncoder().encode(JSON.stringify(cabeca));
  const total = 8 + texto.length + partes.reduce((s, p) => s + p.ct.length, 0);
  const saida = new Uint8Array(total);
  saida.set(MAGIC, 0);
  new DataView(saida.buffer, 0, 8).setUint32(4, texto.length, true);
  saida.set(texto, 8);
  let pos = 8 + texto.length;
  partes.forEach((p) => {
    saida.set(p.ct, pos);
    pos += p.ct.length;
  });
  return saida;
}

/**
 * @param {Uint8Array} bytes contentor cifrado
 * @param {CryptoKey} key
 * @param {string} id
 * @returns {Promise<Uint8Array>} bytes em claro
 */
export async function decifrarFicheiro(bytes, key, id) {
  const { cabeca, inicio } = cabecaDe(bytes);
  if (!cabeca || cabeca.v !== 1 || !Array.isArray(cabeca.partes)) {
    throw new Error('Ficheiro cifrado inválido.');
  }
  const partes = [];
  let pos = inicio;
  for (const parte of cabeca.partes) {
    const ct = bytes.subarray(pos, pos + parte.len);
    if (ct.length !== parte.len) throw new Error('Ficheiro cifrado incompleto.');
    partes.push(await decryptWithKey(key, fromBase64(parte.iv), ct, `blob:${id}:${partes.length}`));
    pos += parte.len;
  }
  const total = partes.reduce((s, p) => s + p.length, 0);
  const saida = new Uint8Array(total);
  let deslocamento = 0;
  partes.forEach((p) => {
    saida.set(p, deslocamento);
    deslocamento += p.length;
  });
  return saida;
}

/** Bytes do browser, com o mesmo tipo do ficheiro. */
export const blobDoFicheiro = (bytes, mimeType = 'application/octet-stream') =>
  new Blob([bytes], { type: mimeType });

/** Cabeça de um contentor, sem decifrar (para saber quantas partes tem). */
export const partesDe = (bytes) => cabecaDe(bytes).cabeca.partes.length;
