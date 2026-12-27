/**
 * Sincronização opcional, cifrada ponta-a-ponta. Sem servidor configurado, não faz nada.
 * Sem rede, as alterações ficam na fila local e seguem quando a ligação voltar.
 */
import {
  deriveKey,
  encryptWithKey,
  decryptWithKey,
  randomBytes,
  toBase64,
  fromBase64,
  SYNC_ITERATIONS,
  WrongPasswordError,
} from '../core/crypto.js';
import { cleanSnapshot, SCHEMA_VERSION } from '../core/schema.js';
import { mergeSnapshots, canonicalSnapshot } from '../core/merge.js';
import { createApi, ApiError, NetworkError, exclusive, normalizeServerUrl } from './api.js';

const MAX_CIPHERTEXT = 8 * 1024 * 1024;
const MAX_KDF_ITERATIONS = 5000000;
const RETRIES = 6; // o primeiro envio e mais cinco, como no contrato (§4.6)
const DEBOUNCE_MS = 4000;

/** Cifra um snapshot no formato do contrato (§4.3). */
export async function encodeSnapshot(snapshot, { key, salt, iterations }) {
  const text = JSON.stringify({ schemaVersion: SCHEMA_VERSION, ...snapshot });
  const { iv, ct } = await encryptWithKey(key, new TextEncoder().encode(text));
  if (ct.length > MAX_CIPHERTEXT) {
    throw new Error('Os textos passam o limite de 8 MB do servidor. Usa a cópia de segurança.');
  }
  return {
    alg: 'AES-256-GCM',
    kdf: { algorithm: 'PBKDF2-HMAC-SHA256', iterations, salt },
    iv: toBase64(iv),
    ciphertext: toBase64(ct),
  };
}

/** Decifra e valida o que veio do servidor. */
export async function decodeSnapshot(remote, { key }) {
  const bytes = await decryptWithKey(key, fromBase64(remote.iv), fromBase64(remote.ciphertext));
  return cleanSnapshot(JSON.parse(new TextDecoder().decode(bytes)));
}

/** @returns {Promise<{key: CryptoKey, salt: string, iterations: number}>} */
export async function deriveSyncKey(passphrase, kdf = null) {
  const iterations = kdf ? kdf.iterations : SYNC_ITERATIONS;
  if (!Number.isInteger(iterations) || iterations < 100000 || iterations > MAX_KDF_ITERATIONS) {
    throw new Error('O servidor devolveu parâmetros de cifra inválidos.');
  }
  const salt = kdf ? kdf.salt : toBase64(randomBytes(16));
  return { key: await deriveKey(passphrase, fromBase64(salt), iterations), salt, iterations };
}

/**
 * @typedef {'off'|'idle'|'syncing'|'offline'|'signed-out'|'needs-passphrase'|'error'} SyncStatus
 */

/**
 * @param {object} repo
 * @param {string} profileId
 * @param {{fetchFn?: typeof fetch, isOnline?: () => boolean}} [options]
 */
export function createSync(repo, profileId, options = {}) {
  const { fetchFn, isOnline = () => navigator.onLine !== false } = options;
  const slot = `sync:${profileId}`;
  const listeners = new Set();
  /** @type {{status: SyncStatus, message: string}} */
  let state = { status: 'off', message: '' };
  let config = null;
  let timer = null;
  let running = null;

  const setState = (status, message = '') => {
    state = { status, message };
    listeners.forEach((fn) => fn(state));
  };
  /** Relê sempre a configuração: outra janela pode ter renovado a sessão. */
  const patch = async (changes) => {
    config = { ...(await repo.device(slot)), ...changes };
    await repo.setDevice(slot, config);
  };
  const apiFor = (baseUrl) =>
    createApi({
      baseUrl,
      ...(fetchFn ? { fetchFn } : {}),
      getTokens: async () => ((await repo.device(slot)) || {}).tokens || null,
      setTokens: (tokens) => patch({ tokens }),
    });

  async function exchange() {
    config = await repo.device(slot);
    if (!config) return setState('off');
    if (!config.tokens) return setState('signed-out');
    if (!isOnline()) return setState('offline');
    setState('syncing');
    const api = apiFor(config.baseUrl);
    const meta = await api.syncMeta();
    if (meta && meta.version === config.version && !repo.pendingCount())
      return finish(meta.version);

    for (let attempt = 0; attempt < RETRIES; attempt += 1) {
      const remote = await api.getSnapshot();
      if (remote && remote.kdf.salt !== config.crypto.salt) return setState('needs-passphrase');
      const theirs = remote
        ? await decodeSnapshot(remote, config.crypto)
        : cleanSnapshot({ schemaVersion: SCHEMA_VERSION });
      const { snapshot, sent } = await repo.mergeWith(
        (local, pending) => mergeSnapshots(local, theirs, pending),
        { remote: theirs },
      );
      if (remote && canonicalSnapshot(snapshot) === canonicalSnapshot(theirs)) {
        await repo.markSent(sent);
        return finish(remote.version);
      }
      try {
        const result = await api.putSnapshot({
          baseVersion: remote ? remote.version : 0,
          deviceId: await repo.device('machineId'),
          ...(await encodeSnapshot(snapshot, config.crypto)),
        });
        await repo.markSent(sent);
        return finish(result.version);
      } catch (error) {
        // Outro dispositivo gravou primeiro: descarregar, fundir e tentar de novo.
        if (!(error instanceof ApiError) || error.code !== 'version_conflict') throw error;
      }
    }
    return setState('error', 'Outro dispositivo está a gravar ao mesmo tempo. Tento mais tarde.');
  }

  async function finish(version) {
    await patch({ version, lastSyncAt: new Date().toISOString() });
    setState('idle');
  }

  function explain(error) {
    if (error instanceof NetworkError) setState('offline');
    else if (error instanceof ApiError && error.status === 401) setState('signed-out');
    else if (error instanceof WrongPasswordError) setState('needs-passphrase');
    else setState('error', error.message);
  }

  const sync = {
    state: () => state,
    config: () => config,
    api: () => (config && config.tokens ? apiFor(config.baseUrl) : null),
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    async start() {
      config = await repo.device(slot);
      if (config) await sync.now();
    },

    /** Sincroniza já. Chamadas simultâneas partilham a mesma execução. */
    now() {
      if (!running) {
        running = exclusive('livroVivo:sync', exchange)
          .catch(explain)
          .finally(() => {
            running = null;
          });
      }
      return running;
    },

    /** Sincroniza daqui a pouco, juntando alterações seguidas. */
    soon() {
      if (!config) return;
      clearTimeout(timer);
      timer = setTimeout(() => sync.now(), DEBOUNCE_MS);
    },

    stop() {
      clearTimeout(timer);
      listeners.clear();
    },

    /**
     * Liga este perfil a uma conta. A frase-passe nunca é guardada nem enviada:
     * fica só a chave derivada, que o browser não deixa exportar. Numa conta que já
     * sincronizou neste dispositivo a chave existe, por isso a frase-passe não volta
     * a ser pedida — é o caso de uma sessão que o servidor terminou (deploy, troca de
     * palavra-passe, 30 dias).
     */
    async connect({ server, email, password, passphrase, create, displayName }) {
      const baseUrl = normalizeServerUrl(server);
      const before = config || (await repo.device(slot));
      const anterior = before && before.crypto && before.baseUrl === baseUrl ? before.crypto : null;
      if (!anterior) {
        if (!passphrase || passphrase.length < 10) {
          throw new Error('A frase-passe de sincronização precisa de pelo menos 10 caracteres.');
        }
        if (passphrase === password) {
          throw new Error('A frase-passe tem de ser diferente da palavra-passe da conta.');
        }
      }
      const api = createApi({ baseUrl, ...(fetchFn ? { fetchFn } : {}) });
      let session;
      try {
        session = create
          ? await api.register({
              email,
              password,
              ...(displayName && displayName.length > 1 ? { displayName } : {}),
            })
          : await api.login({ email, password });
      } catch (error) {
        if (
          !create &&
          anterior &&
          error instanceof ApiError &&
          error.code === 'invalid_credentials'
        ) {
          throw new Error(
            'O servidor já não conhece esta conta — o plano gratuito apaga a base em cada ' +
              'deploy. Marca «criar uma» e usa a mesma palavra-passe: os teus dados sobem outra vez.',
          );
        }
        throw error;
      }
      const tokens = {
        accessToken: session.accessToken,
        refreshToken: session.refreshToken,
      };
      const authed = createApi({
        baseUrl,
        ...(fetchFn ? { fetchFn } : {}),
        getTokens: async () => tokens,
      });
      const remote = await authed.getSnapshot();
      const crypto = anterior || (await deriveSyncKey(passphrase, remote && remote.kdf));
      if (remote) {
        try {
          await decodeSnapshot(remote, crypto); // confirma a frase-passe antes de gravar
        } catch (error) {
          if (anterior && error instanceof WrongPasswordError) {
            throw new Error(
              'Neste servidor os dados foram cifrados com outra frase-passe. Escreve-a no ' +
                'campo «Frase-passe de sincronização» para continuares.',
            );
          }
          throw error;
        }
      }
      config = { baseUrl, email: session.user.email, tokens, crypto, version: 0, lastSyncAt: '' };
      await repo.setDevice(slot, config);
      await sync.now();
    },

    /** Desliga. Os dados locais e os do servidor ficam como estão. */
    async disconnect() {
      const old = config;
      const api = sync.api();
      if (api && old.tokens) await api.logout(old.tokens.refreshToken).catch(() => {});
      await repo.setDevice(slot, null);
      config = null;
      setState('off');
    },
  };
  return sync;
}
