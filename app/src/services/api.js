/** Cliente HTTP do contrato `docs/api-contract.md` (v1). Sem estado próprio. */

const TIMEOUT_MS = 20000;

/** O servidor respondeu com um erro do contrato. */
export class ApiError extends Error {
  constructor(status, code, message, details = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** Sem rede, servidor em baixo ou resposta que não é da API. */
export class NetworkError extends Error {
  constructor() {
    super('Não foi possível falar com o servidor. Os dados continuam guardados neste dispositivo.');
    this.name = 'NetworkError';
  }
}

/** Normaliza o endereço. Só HTTPS, exceto num servidor no próprio computador. */
export function normalizeServerUrl(input) {
  let url;
  try {
    url = new URL(String(input).trim());
  } catch {
    throw new Error('O endereço do servidor não é válido. Exemplo: https://livro.exemplo.ao');
  }
  const local = ['localhost', '127.0.0.1'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) {
    throw new Error('O endereço tem de começar por https://');
  }
  return (url.origin + url.pathname).replace(/\/+$/, '').replace(/\/api\/v1$/, '');
}

async function send(fetchFn, url, { method = 'GET', body, token, timeoutMs = TIMEOUT_MS } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchFn(url, {
      method,
      signal: controller.signal,
      cache: 'no-store',
      credentials: 'omit',
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (response.status === 204) return null;
    const data = await response.json();
    if (response.ok) return data;
    const error = data.error || {};
    throw new ApiError(
      response.status,
      error.code || 'unknown',
      error.message || 'O servidor recusou o pedido.',
      error.details,
    );
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new NetworkError();
  } finally {
    clearTimeout(timer);
  }
}

/** Executa em exclusivo entre janelas, quando o browser o permite. */
export const exclusive = (name, fn) =>
  typeof navigator !== 'undefined' && navigator.locks ? navigator.locks.request(name, fn) : fn();

/**
 * @param {object} options
 * @param {string} options.baseUrl
 * @param {() => Promise<{accessToken: string, refreshToken: string}|null>} [options.getTokens]
 * @param {(tokens: object|null) => Promise<void>} [options.setTokens]
 * @param {typeof fetch} [options.fetchFn]
 */
export function createApi({
  baseUrl,
  getTokens = async () => null,
  setTokens = async () => {},
  fetchFn = (...args) => fetch(...args),
}) {
  const url = (path) => `${baseUrl}/api/v1${path}`;
  const open = (path, options) => send(fetchFn, url(path), options);

  /**
   * O refresh token só serve uma vez e reutilizá-lo revoga a sessão toda. Por isso a
   * renovação é exclusiva e começa por ver se outra janela já renovou.
   */
  const renew = (usedToken) =>
    exclusive('livroVivo:token', async () => {
      const current = await getTokens();
      if (!current) throw new ApiError(401, 'unauthorized', 'A sessão no servidor terminou.');
      if (current.accessToken !== usedToken) return current;
      try {
        const body = { refreshToken: current.refreshToken };
        const next = await open('/auth/refresh', { method: 'POST', body });
        await setTokens(next);
        return next;
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) await setTokens(null);
        throw error;
      }
    });

  /** Binário autenticado (comprovativos): o corpo não é JSON. */
  const authedBlob = async (path) => {
    const tokens = await getTokens();
    if (!tokens) throw new ApiError(401, 'unauthorized', 'A sessão no servidor terminou.');
    const pedir = (token) =>
      fetchFn(url(path), { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
    let response = await pedir(tokens.accessToken);
    if (response.status === 401) {
      const renewed = await renew(tokens.accessToken);
      response = await pedir(renewed.accessToken);
    }
    if (!response.ok) {
      const detalhe = await response
        .json()
        .then((corpo) => corpo.error || {})
        .catch(() => ({}));
      throw new ApiError(
        response.status,
        detalhe.code || 'unknown',
        detalhe.message || 'O servidor recusou o pedido.',
      );
    }
    return response.blob();
  };

  const authed = async (path, options = {}) => {
    const tokens = await getTokens();
    if (!tokens) throw new ApiError(401, 'unauthorized', 'A sessão no servidor terminou.');
    try {
      return await open(path, { ...options, token: tokens.accessToken });
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401) throw error;
      const renewed = await renew(tokens.accessToken);
      return open(path, { ...options, token: renewed.accessToken });
    }
  };

  /** Pedido binário autenticado (ficheiros cifrados, §28), com renovação da sessão. */
  const bin = async (
    path,
    { method = 'GET', body = null, timeoutMs = 300000, como = 'blob' } = {},
  ) => {
    const pedir = async (token) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        return await fetchFn(url(path), {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            ...(body ? { 'Content-Type': 'application/octet-stream' } : {}),
          },
          body,
          signal: controller.signal,
          cache: 'no-store',
        });
      } finally {
        clearTimeout(timer);
      }
    };
    let tokens = await getTokens();
    if (!tokens) throw new ApiError(401, 'unauthorized', 'A sessão no servidor terminou.');
    let response;
    try {
      response = await pedir(tokens.accessToken);
    } catch {
      throw new NetworkError();
    }
    if (response.status === 401) {
      tokens = await renew(tokens.accessToken);
      try {
        response = await pedir(tokens.accessToken);
      } catch {
        throw new NetworkError();
      }
    }
    if (!response.ok) {
      const detalhe = await response
        .json()
        .then((corpo) => corpo.error || {})
        .catch(() => ({}));
      throw new ApiError(
        response.status,
        detalhe.code || 'unknown',
        detalhe.message || 'O servidor recusou o pedido.',
        detalhe.details,
      );
    }
    if (response.status === 204) return null;
    return como === 'json' ? response.json() : response.blob();
  };

  return {
    register: (body) => open('/auth/register', { method: 'POST', body }),
    login: (body) => open('/auth/login', { method: 'POST', body }),
    logout: (refreshToken) => authed('/auth/logout', { method: 'POST', body: { refreshToken } }),
    changePassword: (body) => authed('/auth/password', { method: 'POST', body }),
    syncMeta: async () => (await authed('/sync/meta')).meta,
    getSnapshot: async () => (await authed('/sync/snapshot')).snapshot,
    putSnapshot: (body) => authed('/sync/snapshot', { method: 'PUT', body }),
    licenceKey: async () => (await open('/license/public-key')).publicKey,
    verifyLicence: (body) => open('/license/verify', { method: 'POST', body }),
    createShare: async (body) => (await authed('/book/shares', { method: 'POST', body })).share,
    listShares: async () => (await authed('/book/shares')).shares,
    revokeShare: (id) => authed(`/book/shares/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    // Quatro pesquisas externas e uma triagem: pode chegar perto de um minuto.
    vidaSearch: (body) => authed('/vida/search', { method: 'POST', body, timeoutMs: 60000 }),
    vidaSearches: async () => (await authed('/vida/searches')).searches,
    vidaSearchOne: (id) => authed(`/vida/searches/${encodeURIComponent(id)}`),
    vidaSetVerdict: (id, veredicto) =>
      authed(`/vida/findings/${encodeURIComponent(id)}`, { method: 'PATCH', body: { veredicto } }),
    vidaDeleteSearch: (id) =>
      authed(`/vida/searches/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    // Fontes próprias (§13): extração e proposta podem levar perto de um minuto.
    vidaSources: async () => (await authed('/vida/sources')).sources,
    vidaSourceOne: (id) => authed(`/vida/sources/${encodeURIComponent(id)}`),
    vidaCreateSource: (body) => authed('/vida/sources', { method: 'POST', body, timeoutMs: 90000 }),
    vidaUpdateSource: (id, body) =>
      authed(`/vida/sources/${encodeURIComponent(id)}`, { method: 'PATCH', body }),
    vidaApproveSource: (id) =>
      authed(`/vida/sources/${encodeURIComponent(id)}/approve`, { method: 'POST', body: {} }),
    vidaRejectSource: (id) =>
      authed(`/vida/sources/${encodeURIComponent(id)}/reject`, { method: 'POST', body: {} }),
    vidaDeleteSource: (id) =>
      authed(`/vida/sources/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    // Livros (§14): o índice e cada capítulo são uma escrita completa do Gemini.
    booksCategories: async () => (await open('/books/categories')).categories,
    books: async () => (await authed('/books')).books,
    bookOne: (id) => authed(`/books/${encodeURIComponent(id)}`),
    createBook: (body) => authed('/books', { method: 'POST', body }),
    booksOutline: (id, body = {}) =>
      authed(`/books/${encodeURIComponent(id)}/outline`, {
        method: 'POST',
        body,
        timeoutMs: 120000,
      }),
    booksGenerateChapter: (id, numero, body = {}) =>
      authed(`/books/${encodeURIComponent(id)}/chapters/${numero}/generate`, {
        method: 'POST',
        body,
        timeoutMs: 120000,
      }),
    // Melhorar: a IA reescreve a partir do que o autor escreve. Não grava nada.
    booksImproveChapter: (id, numero, body = {}) =>
      authed(`/books/${encodeURIComponent(id)}/chapters/${numero}/improve`, {
        method: 'POST',
        body,
        timeoutMs: 120000,
      }),
    updateBook: (id, body) => authed(`/books/${encodeURIComponent(id)}`, { method: 'PATCH', body }),
    updateBookChapter: (id, numero, body) =>
      authed(`/books/${encodeURIComponent(id)}/chapters/${numero}`, { method: 'PATCH', body }),
    deleteBook: (id) => authed(`/books/${encodeURIComponent(id)}`, { method: 'DELETE' }),

    // Colaboração à distância (§18): o autor cria links; quem colabora não tem conta.
    collabCreateLink: (body) => authed('/collab/links', { method: 'POST', body }),
    collabLinks: () => authed('/collab/links'),
    collabRevokeLink: (id) =>
      authed(`/collab/links/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    collabSubmissions: (status = 'pending') =>
      authed(`/collab/submissions?status=${encodeURIComponent(status)}`),
    collabSubmissionMedia: (id) => authed(`/collab/submissions/${encodeURIComponent(id)}/media`),
    collabReview: (id, decision) =>
      authed(`/collab/submissions/${encodeURIComponent(id)}/review`, {
        method: 'POST',
        body: { decision },
      }),

    // Ethical Will por email (§19): o envelope cifrado vai ao servidor; a palavra-passe
    // viaja para o destinatário e não fica guardada.
    // Um vídeo selado leva a cifra (até ~14 MB): o tempo limite é maior.
    sealCreate: (body) => authed('/seals', { method: 'POST', body, timeoutMs: 240000 }),
    seals: async () => (await authed('/seals')).seals,
    sealWelcome: (id, password) =>
      authed(`/seals/${encodeURIComponent(id)}/welcome`, {
        method: 'POST',
        body: { password },
        timeoutMs: 60000,
      }),
    sealRevoke: (id) => authed(`/seals/${encodeURIComponent(id)}`, { method: 'DELETE' }),

    // A pergunta da semana (§23): ligar, desligar e ver quando é a próxima.
    getDigest: async () => (await authed('/digest')).digest,
    setDigest: async (body) => (await authed('/digest', { method: 'PUT', body })).digest,

    // Ficheiros cifrados (§28): fotografia, áudio e vídeo guardados no servidor.
    listBlobs: () => bin('/blobs', { como: 'json' }),
    putBlob: (id, bytes) =>
      bin(`/blobs/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body:
          bytes instanceof Blob ? bytes : new Blob([bytes], { type: 'application/octet-stream' }),
      }),
    getBlob: (id) => bin(`/blobs/${encodeURIComponent(id)}`),
    deleteBlob: (id) => bin(`/blobs/${encodeURIComponent(id)}`, { method: 'DELETE' }),

    // Um livro já escrito entra na biblioteca (§25.3).
    booksImport: (body) => authed('/books/import', { method: 'POST', body, timeoutMs: 120000 }),

    // Importação de memórias (§24): ler o ficheiro, transcrever e dividir em rascunhos.
    importExtract: (body) => authed('/import/extract', { method: 'POST', body, timeoutMs: 90000 }),
    importTranscribe: (body) =>
      authed('/import/transcribe', { method: 'POST', body, timeoutMs: 180000 }),
    importStructure: (body) =>
      authed('/import/structure', { method: 'POST', body, timeoutMs: 120000 }),

    // Perguntas de seguimento (§21): lê o que foi contado e devolve perguntas curtas.
    followUps: (body) => authed('/follow-ups', { method: 'POST', body, timeoutMs: 40000 }),

    // Ilustração (§20): o texto da memória é o prompt; a imagem volta em base64.
    illustrate: (body) => authed('/illustrate', { method: 'POST', body, timeoutMs: 120000 }),

    // Conversa segura (§17): o histórico vai no pedido e não fica guardado no servidor.
    conversar: (body) => authed('/conversa', { method: 'POST', body, timeoutMs: 90000 }),

    // Voz para texto (§16): o áudio vai em base64 e o servidor devolve o texto.
    // Um áudio longo pode levar perto de um minuto a transcrever.
    transcribeAudio: (body) => authed('/transcribe', { method: 'POST', body, timeoutMs: 120000 }),

    // Painel comercial (§15): só com um Bearer de administrador.
    adminRequests: (query = '') => authed(`/admin/license-requests${query}`),
    adminRequest: async (id) =>
      (await authed(`/admin/license-requests/${encodeURIComponent(id)}`)).pedido,
    adminProof: (id) =>
      authedBlob(`/admin/license-requests/${encodeURIComponent(id)}/comprovativo`),
    adminPay: async (id) =>
      (
        await authed(`/admin/license-requests/${encodeURIComponent(id)}/pay`, {
          method: 'POST',
          body: {},
        })
      ).pedido,
    adminApprove: (id) =>
      authed(`/admin/license-requests/${encodeURIComponent(id)}/approve`, {
        method: 'POST',
        body: {},
      }),
    adminReject: async (id, nota) =>
      (
        await authed(`/admin/license-requests/${encodeURIComponent(id)}/reject`, {
          method: 'POST',
          body: { nota },
        })
      ).pedido,
    adminResend: async (id) =>
      (
        await authed(`/admin/license-requests/${encodeURIComponent(id)}/resend`, {
          method: 'POST',
          body: {},
        })
      ).pedido,
    adminPackages: async () => (await authed('/admin/packages')).packages,
    adminCreatePackage: async (body) =>
      (await authed('/admin/packages', { method: 'POST', body })).package,
    adminUpdatePackage: async (id, body) =>
      (await authed(`/admin/packages/${encodeURIComponent(id)}`, { method: 'PATCH', body }))
        .package,
    adminDeletePackage: (id) =>
      authed(`/admin/packages/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    adminAccounts: async (query = '') => authed(`/admin/accounts${query}`),
    adminSetQuota: async (id, quotaBytes) =>
      (
        await authed(`/admin/accounts/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: { quotaBytes },
        })
      ).conta,
    adminResetPassword: (id) =>
      authed(`/admin/accounts/${encodeURIComponent(id)}/reset-password`, {
        method: 'POST',
        body: {},
      }),
    adminSettings: () => authed('/admin/settings'),
    adminUpdateSettings: (body) => authed('/admin/settings', { method: 'PATCH', body }),
    adminAudit: async (query = '') => authed(`/admin/audit${query}`),
  };
}
