// Primas criptográficas do servidor: argon2id para palavras-passe, JWT HS256,
// tokens aleatórios e helpers Base64/Base64url.
import crypto from 'node:crypto';
import argon2 from 'argon2';

export async function hashPassword(password) {
  return argon2.hash(password, { type: argon2.argon2id });
}

export async function verifyPassword(hash, password) {
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}

export function sha256Hex(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}

export function randomId(prefix, bytes = 9) {
  const body = crypto.randomBytes(bytes).toString('base64url').replace(/[_-]/g, '').slice(0, 10);
  return `${prefix}_${body}`;
}

export function nowIso() {
  return new Date().toISOString();
}

export function addSecondsIso(seconds, from = new Date()) {
  return new Date(from.getTime() + seconds * 1000).toISOString();
}

export function b64urlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64url');
}

export function b64urlDecodeToBuffer(input) {
  return Buffer.from(String(input), 'base64url');
}

export function b64DecodeStrict(value) {
  // Base64 padrão com padding; rejeita caracteres fora do alfabeto.
  if (typeof value !== 'string' || value.length === 0) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
  if (value.length % 4 !== 0) return null;
  const buf = Buffer.from(value, 'base64');
  // Buffer.from é permissivo; confirmar que o re-encode coincide.
  if (buf.toString('base64') !== value) return null;
  return buf;
}

function signHmac(data, secret) {
  return crypto.createHmac('sha256', secret).update(data).digest('base64url');
}

export function signJwt(payload, secret, ttlSec, typ = 'access') {
  const iat = Math.floor(Date.now() / 1000);
  const header = b64urlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = { ...payload, typ, iat, exp: iat + ttlSec };
  const payloadPart = b64urlEncode(JSON.stringify(body));
  const signature = signHmac(`${header}.${payloadPart}`, secret);
  return { token: `${header}.${payloadPart}.${signature}`, iat, exp: body.exp };
}

export function verifyJwt(token, secret) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerPart, payloadPart, signaturePart] = parts;
  const expected = signHmac(`${headerPart}.${payloadPart}`, secret);
  const a = Buffer.from(signaturePart);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  let header;
  let payload;
  try {
    header = JSON.parse(b64urlDecodeToBuffer(headerPart).toString('utf8'));
    payload = JSON.parse(b64urlDecodeToBuffer(payloadPart).toString('utf8'));
  } catch {
    return null;
  }
  if (header.alg !== 'HS256') return null;
  const now = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= now) return null;
  return payload;
}
