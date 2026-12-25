// Licenças assinadas Ed25519 — ver docs/api-contract.md §5.
// Formato do código: LV2.<payload_b64url>.<assinatura_b64url>
// A assinatura cobre os bytes UTF-8 de "LV2." + payload_b64url.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { b64urlEncode } from './crypto.js';

const CODE_RE = /^LV2\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/;

function rawPublicKey(publicKey) {
  const spki = publicKey.export({ format: 'der', type: 'spki' });
  return spki.subarray(spki.length - 32);
}

export function loadOrCreateLicenseKeys(config, { allowGenerate = true } = {}) {
  // 1) chave em env (PEM, com \n literais ou reais)
  if (config.licensePrivateKey) {
    const pem = config.licensePrivateKey.includes('\\n')
      ? config.licensePrivateKey.replace(/\\n/g, '\n')
      : config.licensePrivateKey;
    const privateKey = crypto.createPrivateKey(pem);
    const publicKey = crypto.createPublicKey(privateKey);
    return buildKeys(privateKey, publicKey, config.licenseKeyId);
  }

  // 2) ficheiro
  const keyPath = config.licensePrivateKeyPath;
  if (fs.existsSync(keyPath)) {
    const pem = fs.readFileSync(keyPath, 'utf8');
    const privateKey = crypto.createPrivateKey(pem);
    const publicKey = crypto.createPublicKey(privateKey);
    return buildKeys(privateKey, publicKey, config.licenseKeyId);
  }

  if (!allowGenerate) {
    throw new Error(
      `Chave privada de licenças em falta (LICENSE_PRIVATE_KEY ou ${keyPath}).`,
    );
  }

  // 3) desenvolvimento: gera e guarda (permissões 600)
  fs.mkdirSync(path.dirname(keyPath), { recursive: true });
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const pem = privateKey.export({ format: 'pem', type: 'pkcs8' });
  fs.writeFileSync(keyPath, pem, { mode: 0o600 });
  console.warn(
    `Chave Ed25519 de licenças gerada em ${keyPath}. Em produção, faça backup desta chave — sem ela não se emitem licenças.`,
  );
  return buildKeys(privateKey, publicKey, config.licenseKeyId);
}

function buildKeys(privateKey, publicKey, keyId) {
  const raw = rawPublicKey(publicKey);
  const jwk = publicKey.export({ format: 'jwk' });
  return {
    privateKey,
    publicKey,
    keyId,
    publicInfo: {
      algorithm: 'Ed25519',
      keyId,
      format: 'raw-32-bytes-base64',
      publicKey: raw.toString('base64'),
      jwk: { kty: 'OKP', crv: 'Ed25519', x: jwk.x, kid: keyId },
    },
  };
}

/** Cria um código assinado a partir dos dados da licença. */
export function issueLicenseCode(keys, license, extra = {}) {
  const expSec =
    license.expires_at === null || license.expires_at === undefined
      ? null
      : Math.floor(new Date(license.expires_at).getTime() / 1000);
  const payload = {
    v: 1,
    id: license.id,
    plan: license.plan,
    iat: Math.floor(new Date(license.created_at || Date.now()).getTime() / 1000),
    exp: expSec,
    maxDevices: license.max_devices,
  };
  // Licenças do site (§15) ficam ligadas à conta e ao pacote comprado.
  if (license.user_id) payload.sub = license.user_id;
  if (Number.isInteger(license.package_gb)) payload.pkg = license.package_gb;
  if (extra.sub) payload.sub = extra.sub;
  if (Number.isInteger(extra.pkg)) payload.pkg = extra.pkg;
  const payloadPart = b64urlEncode(JSON.stringify(payload));
  const signingInput = `LV2.${payloadPart}`;
  const signature = crypto.sign(null, Buffer.from(signingInput, 'utf8'), keys.privateKey);
  const sigPart = signature.toString('base64url');
  return {
    code: `LV2.${payloadPart}.${sigPart}`,
    payload,
    keyPrefix: `LV2.${payloadPart.slice(0, 8)}`,
  };
}

/** Verifica a assinatura e o formato do código. Devolve payload ou null. */
export function parseAndVerifyLicenseCode(code, publicKey) {
  if (typeof code !== 'string' || code.length > 1024) return null;
  const m = CODE_RE.exec(code);
  if (!m) return null;
  const [, payloadPart, sigPart] = m;
  const signingInput = `LV2.${payloadPart}`;
  let signature;
  try {
    signature = Buffer.from(sigPart, 'base64url');
  } catch {
    return null;
  }
  if (signature.length !== 64) return null;
  let ok = false;
  try {
    ok = crypto.verify(null, Buffer.from(signingInput, 'utf8'), publicKey, signature);
  } catch {
    ok = false;
  }
  if (!ok) return null;
  let payload;
  try {
    payload = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (
    !payload ||
    payload.v !== 1 ||
    typeof payload.id !== 'string' ||
    !['lifetime', 'annual', 'trial'].includes(payload.plan) ||
    typeof payload.iat !== 'number' ||
    !(payload.exp === null || typeof payload.exp === 'number') ||
    typeof payload.maxDevices !== 'number'
  ) {
    return null;
  }
  return { payload, payloadPart, signaturePart: sigPart };
}
