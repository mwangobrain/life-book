/** Verificação de licenças. A licença nunca bloqueia dados nem módulos locais. */
import { normalizeCode, codeType, generateDemoCode, readSignedCode } from '../core/licence.js';
import { LICENCE_PUBLIC_KEY } from '../config.js';
import { createApi, normalizeServerUrl, ApiError, NetworkError } from './api.js';

const REJECTED = ['license_invalid', 'license_revoked', 'license_expired', 'device_limit_reached'];
const RECHECK_MS = 24 * 60 * 60 * 1000;

/** Cria e ativa um código de demonstração, válido só neste dispositivo. */
export async function activateDemo(repo) {
  const licence = {
    code: generateDemoCode(),
    status: 'demo',
    machineId: await repo.device('machineId'),
    generatedAt: new Date().toISOString(),
  };
  await repo.setDevice('licence', licence);
  return licence;
}

/**
 * Confirma a assinatura no dispositivo e depois ativa no servidor.
 * Sem rede, um código autêntico fica como 'signed', à espera de ativação.
 * @param {{code: string, server: string}} input
 * @param {{fetchFn?: typeof fetch, pinnedKey?: string}} [options]
 */
export async function verifyLicence(repo, { code, server }, options = {}) {
  const { fetchFn, pinnedKey = LICENCE_PUBLIC_KEY } = options;
  const key = normalizeCode(code);
  const current = await repo.device('licence');
  const machineId = await repo.device('machineId');
  if (codeType(key) === 'demo') {
    if (current && current.status === 'demo' && current.code === key) return current;
    throw new Error('Este código de demonstração não foi criado neste dispositivo.');
  }
  if (codeType(key) !== 'signed') {
    throw new Error('O código não está completo. Começa por LV2. e deve ser colado inteiro.');
  }
  const baseUrl = normalizeServerUrl(server);
  const api = createApi({ baseUrl, ...(fetchFn ? { fetchFn } : {}) });
  const publicKey = pinnedKey || (await api.licenceKey());
  const payload = await readSignedCode(key, publicKey);
  if (!payload) throw new Error('Este código não é autêntico ou foi copiado com erros.');

  const same = current && current.code === key;
  const licence = {
    code: key,
    machineId,
    server: baseUrl,
    plan: payload.plan,
    expiresAt: payload.exp ? new Date(payload.exp * 1000).toISOString() : null,
  };
  try {
    const { license } = await api.verifyLicence({
      licenseCode: key,
      deviceId: machineId,
      deviceName: 'O Livro Vivo',
    });
    Object.assign(licence, {
      status: 'verified',
      plan: license.plan,
      expiresAt: license.expiresAt || licence.expiresAt,
      verifiedAt: new Date().toISOString(),
    });
    await repo.setDevice('licence', licence);
    return licence;
  } catch (error) {
    if (error instanceof ApiError && REJECTED.includes(error.code)) {
      await repo.setDevice('licence', { ...licence, status: 'invalid', reason: error.message });
    } else if (error instanceof NetworkError && !same) {
      const signed = { ...licence, status: 'signed' };
      await repo.setDevice('licence', signed);
      return signed;
    }
    throw error;
  }
}

/** Com rede, repete a verificação no máximo uma vez por dia, para aplicar revogações. */
export async function recheckLicence(repo, options = {}) {
  const licence = await repo.device('licence');
  if (!licence || !['verified', 'signed'].includes(licence.status)) return;
  if (licence.verifiedAt && Date.now() - Date.parse(licence.verifiedAt) < RECHECK_MS) return;
  await verifyLicence(repo, licence, options).catch(() => {});
}
