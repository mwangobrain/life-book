// Router e pipeline HTTP do servidor (sem framework). Mantém o contrato §1.
import crypto from 'node:crypto';
import { ApiError, errors } from './errors.js';
import {
  applyCors,
  clientIp,
  readJsonBody,
  readRawBody,
  securityHeaders,
  sendError,
  sendFile,
  sendHtml,
  sendJson,
  sendNoContent,
} from './http.js';
import { SlidingWindowLimiter, RATE_RULES } from './rate-limit.js';
import { nowIso } from './crypto.js';
import * as authRoutes from './routes/auth.js';
import * as syncRoutes from './routes/sync.js';
import * as licenseRoutes from './routes/license.js';
import * as adminRoutes from './routes/admin.js';
import * as bookRoutes from './routes/book.js';
import * as vidaRoutes from './routes/vida.js';
import * as vidaSourceRoutes from './routes/vida-sources.js';
import * as bookIaRoutes from './routes/books.js';
import * as vozRoutes from './routes/voz.js';
import * as conversaRoutes from './routes/conversa.js';
import * as seguimentoRoutes from './routes/seguimento.js';
import * as digestRoutes from './routes/digest.js';
import * as blobRoutes from './routes/blobs.js';
import * as importRoutes from './routes/import.js';
import * as collabRoutes from './routes/collab.js';
import * as sealRoutes from './routes/seals.js';
import * as ilustrarRoutes from './routes/ilustrar.js';
import * as comercialRoutes from './routes/comercial.js';
import * as adminComercialRoutes from './routes/admin-comercial.js';
import { createVidaService } from './vida/index.js';
import { createSourcesService } from './vida/sources.js';
import { createBooksService } from './books/index.js';
import { createTranscribeService } from './voz/index.js';
import { createConversaService } from './conversa/index.js';
import { createSeguimentoService } from './seguimento/index.js';
import { createImportService } from './import/index.js';
import { applySchema, seedDefaultPackages } from './schema.js';
import { seedSettings } from './settings.js';
import { createMailer } from './mail.js';
import { createIlustrarService } from './ilustrar/index.js';
import { quotasDe } from './comercial/quotas.js';

function compilePath(pattern) {
  const keys = [];
  const escaped = pattern
    .split('/')
    .map((seg) => {
      if (seg.startsWith(':')) {
        keys.push(seg.slice(1));
        return '([^/]+)';
      }
      return seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('/');
  return { regex: new RegExp(`^${escaped}$`), keys };
}

function health(ctx) {
  return {
    status: 200,
    body: {
      status: 'ok',
      service: 'livro-vivo-server',
      apiVersion: ctx.config.apiVersion,
      appVersion: ctx.config.appVersion,
      time: nowIso(),
    },
  };
}

export function createApp({
  config,
  db,
  keys,
  limiter = new SlidingWindowLimiter(),
  vidaProviders,
  booksProviders,
  vozProviders,
  conversaProviders,
  seguimentoProviders,
  importProviders,
  ilustrarProviders,
  mailer = null,
}) {
  applySchema(db, { defaultPackages: false });
  seedDefaultPackages(db, config);
  seedSettings(db, config);
  const mail = mailer || createMailer(config);
  const vida = createVidaService({ config, providers: vidaProviders });
  const sources = createSourcesService({ config, providers: vidaProviders });
  const books = createBooksService({ config, providers: booksProviders });
  const voz = createTranscribeService({ config, providers: vozProviders });
  const conversa = createConversaService({ config, providers: conversaProviders });
  const seguimento = createSeguimentoService({ config, providers: seguimentoProviders });
  const importar = createImportService({ config, providers: importProviders });
  const ilustrar = createIlustrarService({ config, providers: ilustrarProviders });
  // O documento viaja em base64 (§13), por isso esta rota aceita um corpo maior que o normal.
  const sourceBodyBytes = Math.ceil((config.vidaMaxDocumentBytes * 4) / 3) + 128 * 1024;
  // O áudio também viaja em base64 (§16): a rota da voz aceita o corpo do tamanho do limite.
  const vozBodyBytes = Math.ceil((config.transcribeMaxBytes * 4) / 3) + 128 * 1024;
  // A importação aceita um ficheiro (PDF, DOCX, áudio ou vídeo) em base64 (§24).
  const importBodyBytes = Math.ceil((config.importMaxFileBytes * 4) / 3) + 256 * 1024;
  // Um ficheiro cifrado chega em bytes puros (§28).
  const blobBodyBytes = config.blobMaxBytes + 64 * 1024;
  // A memória enviada por link leva texto e uma imagem em base64 (§18).
  const collabBodyBytes = Math.ceil((config.collabMaxFileBytes * 4) / 3) + 512 * 1024;

  const defs = [
    ['GET', '/api/v1/health', health, { rate: 'publicRead' }],
    ['POST', '/api/v1/auth/register', authRoutes.register, { rate: 'register' }],
    ['POST', '/api/v1/auth/login', authRoutes.login, { rate: 'login' }],
    ['POST', '/api/v1/auth/refresh', authRoutes.refresh, { rate: 'refresh' }],
    ['POST', '/api/v1/auth/logout', authRoutes.logout, { auth: 'user' }],
    ['GET', '/api/v1/auth/me', authRoutes.me, { auth: 'user' }],
    ['POST', '/api/v1/auth/password', authRoutes.changePassword, { auth: 'user' }],

    ['GET', '/api/v1/sync/meta', syncRoutes.getMeta, { auth: 'user' }],
    ['GET', '/api/v1/sync/snapshot', syncRoutes.getSnapshot, { auth: 'user' }],
    ['PUT', '/api/v1/sync/snapshot', syncRoutes.putSnapshot, { auth: 'user' }],
    ['DELETE', '/api/v1/sync/snapshot', syncRoutes.deleteSnapshot, { auth: 'user' }],

    ['GET', '/api/v1/license/public-key', licenseRoutes.getPublicKey, { rate: 'publicRead' }],
    ['POST', '/api/v1/license/verify', licenseRoutes.verifyLicense, { rate: 'licenseVerify' }],

    ['GET', '/api/v1/admin/licenses', adminRoutes.listLicenses, { auth: 'admin' }],
    ['POST', '/api/v1/admin/licenses', adminRoutes.createLicenses, { auth: 'admin' }],
    ['GET', '/api/v1/admin/licenses/:id', adminRoutes.getLicense, { auth: 'admin' }],
    ['PATCH', '/api/v1/admin/licenses/:id', adminRoutes.patchLicense, { auth: 'admin' }],
    ['DELETE', '/api/v1/admin/licenses/:id', adminRoutes.revokeLicense, { auth: 'admin' }],
    ['DELETE', '/api/v1/admin/licenses/:id/activations/:deviceId', adminRoutes.deleteActivation, { auth: 'admin' }],
    ['POST', '/api/v1/admin/licenses/:id/reissue-code', adminRoutes.reissueCode, { auth: 'admin' }],
    ['GET', '/api/v1/admin/stats', adminRoutes.stats, { auth: 'admin' }],

    // Camada comercial (§15) — público.
    ['GET', '/api/v1/public/packages', comercialRoutes.getPackages, { rate: 'publicRead' }],
    ['POST', '/api/v1/license-requests', comercialRoutes.createLicenseRequest, {}],
    ['GET', '/api/v1/license-requests/:id', comercialRoutes.getLicenseRequest, { rate: 'publicRead' }],
    ['GET', '/api/v1/license-requests/:id/recibo', comercialRoutes.getReceipt, { rate: 'publicRead' }],
    [
      'POST',
      '/api/v1/license-requests/:id/comprovativo',
      comercialRoutes.uploadProof,
      { maxBodyBytes: Math.ceil((config.comprovativoMaxBytes * 4) / 3) + 256 * 1024 },
    ],

    // Camada comercial (§15) — painel de administração.
    ['GET', '/api/v1/admin/license-requests', adminComercialRoutes.getRequests, { auth: 'admin' }],
    ['GET', '/api/v1/admin/license-requests/:id', adminComercialRoutes.getRequest, { auth: 'admin' }],
    [
      'GET',
      '/api/v1/admin/license-requests/:id/comprovativo',
      adminComercialRoutes.getProof,
      { auth: 'admin' },
    ],
    ['POST', '/api/v1/admin/license-requests/:id/pay', adminComercialRoutes.payRequest, { auth: 'admin' }],
    ['POST', '/api/v1/admin/license-requests/:id/approve', adminComercialRoutes.approve, { auth: 'admin' }],
    ['POST', '/api/v1/admin/license-requests/:id/reject', adminComercialRoutes.reject, { auth: 'admin' }],
    ['POST', '/api/v1/admin/license-requests/:id/resend', adminComercialRoutes.resend, { auth: 'admin' }],
    ['GET', '/api/v1/admin/packages', adminComercialRoutes.getPackagesAdmin, { auth: 'admin' }],
    ['POST', '/api/v1/admin/packages', adminComercialRoutes.postPackage, { auth: 'admin' }],
    ['PATCH', '/api/v1/admin/packages/:id', adminComercialRoutes.patchPackageRoute, { auth: 'admin' }],
    ['DELETE', '/api/v1/admin/packages/:id', adminComercialRoutes.deletePackageRoute, { auth: 'admin' }],
    ['GET', '/api/v1/admin/accounts', adminComercialRoutes.getAccounts, { auth: 'admin' }],
    ['PATCH', '/api/v1/admin/accounts/:id', adminComercialRoutes.patchAccount, { auth: 'admin' }],
    [
      'POST',
      '/api/v1/admin/accounts/:id/reset-password',
      adminComercialRoutes.resetPassword,
      { auth: 'admin' },
    ],
    ['GET', '/api/v1/admin/settings', adminComercialRoutes.getSettings, { auth: 'admin' }],
    ['PATCH', '/api/v1/admin/settings', adminComercialRoutes.patchSettings, { auth: 'admin' }],
    ['GET', '/api/v1/admin/audit', adminComercialRoutes.getAudit, { auth: 'admin' }],

    ['GET', '/api/v1/book/shares', bookRoutes.listShares, { auth: 'user' }],
    ['POST', '/api/v1/book/shares', bookRoutes.createShare, { auth: 'user' }],
    ['PATCH', '/api/v1/book/shares/:id', bookRoutes.patchShare, { auth: 'user' }],
    ['DELETE', '/api/v1/book/shares/:id', bookRoutes.revokeShare, { auth: 'user' }],
    ['POST', '/api/v1/book/public/:shareId/unlock', bookRoutes.unlockShare, {}],
    ['GET', '/api/v1/book/public/:shareId/content', bookRoutes.getPublicContent, { rate: 'publicRead' }],

    ['POST', '/api/v1/vida/search', vidaRoutes.createSearch, { auth: 'user', rate: 'vidaSearch' }],
    ['GET', '/api/v1/vida/searches', vidaRoutes.listSearches, { auth: 'user' }],
    ['GET', '/api/v1/vida/searches/:id', vidaRoutes.getSearch, { auth: 'user' }],
    ['PATCH', '/api/v1/vida/findings/:id', vidaRoutes.patchFinding, { auth: 'user' }],
    ['DELETE', '/api/v1/vida/searches/:id', vidaRoutes.deleteSearch, { auth: 'user' }],

    [
      'POST',
      '/api/v1/vida/sources',
      vidaSourceRoutes.createSource,
      { auth: 'user', rate: 'vidaSources', maxBodyBytes: sourceBodyBytes },
    ],
    ['GET', '/api/v1/vida/sources', vidaSourceRoutes.listSources, { auth: 'user' }],
    ['GET', '/api/v1/vida/sources/:id', vidaSourceRoutes.getSource, { auth: 'user' }],
    ['PATCH', '/api/v1/vida/sources/:id', vidaSourceRoutes.patchSource, { auth: 'user' }],
    ['POST', '/api/v1/vida/sources/:id/approve', vidaSourceRoutes.approveSource, { auth: 'user' }],
    ['POST', '/api/v1/vida/sources/:id/reject', vidaSourceRoutes.rejectSource, { auth: 'user' }],
    ['DELETE', '/api/v1/vida/sources/:id', vidaSourceRoutes.deleteSource, { auth: 'user' }],

    // Livros (§14). As categorias são públicas; o resto é sempre do dono.
    ['GET', '/api/v1/books/categories', bookIaRoutes.listCategories, { rate: 'publicRead' }],
    ['GET', '/api/v1/books', bookIaRoutes.listBooks, { auth: 'user' }],
    ['POST', '/api/v1/books', bookIaRoutes.createBook, { auth: 'user' }],
    // Um livro já escrito entra na biblioteca sem passar pela IA (§25.3).
    [
      'POST',
      '/api/v1/books/import',
      bookIaRoutes.importBook,
      { auth: 'user', rate: 'bookImport', maxBodyBytes: importBodyBytes },
    ],
    ['GET', '/api/v1/books/:id', bookIaRoutes.getBook, { auth: 'user' }],
    ['PATCH', '/api/v1/books/:id', bookIaRoutes.patchBook, { auth: 'user' }],
    ['DELETE', '/api/v1/books/:id', bookIaRoutes.deleteBook, { auth: 'user' }],
    [
      'POST',
      '/api/v1/books/:id/outline',
      bookIaRoutes.generateOutline,
      { auth: 'user', rate: 'bookGenerate' },
    ],
    [
      'POST',
      '/api/v1/books/:id/chapters/:n/generate',
      bookIaRoutes.generateChapter,
      { auth: 'user', rate: 'bookGenerate' },
    ],
    [
      'POST',
      '/api/v1/books/:id/chapters/:n/improve',
      bookIaRoutes.improveChapter,
      { auth: 'user', rate: 'bookGenerate' },
    ],
    ['PATCH', '/api/v1/books/:id/chapters/:n', bookIaRoutes.patchChapter, { auth: 'user' }],

    // Voz para texto (§16): gravação ou ficheiro de áudio → texto, que o autor revê.
    [
      'POST',
      '/api/v1/transcribe',
      vozRoutes.transcribe,
      { auth: 'user', rate: 'transcribe', maxBodyBytes: vozBodyBytes },
    ],

    // Ilustração de uma memória (§20): o texto é o prompt, a imagem volta sem ficar guardada.
    ['POST', '/api/v1/illustrate', ilustrarRoutes.gerar, { auth: 'user', rate: 'illustrate' }],

    // Conversa segura (§17): o histórico vai no pedido, o servidor não guarda nada.
    ['POST', '/api/v1/conversa', conversaRoutes.conversar, { auth: 'user', rate: 'conversa' }],

    // Ficheiros cifrados (§28): fotografias, áudios e vídeos guardados no servidor.
    ['GET', '/api/v1/blobs', blobRoutes.listar, { auth: 'user' }],
    [
      'PUT',
      '/api/v1/blobs/:id',
      blobRoutes.enviar,
      { auth: 'user', rawBody: true, rate: 'blobUpload', maxBodyBytes: blobBodyBytes },
    ],
    ['GET', '/api/v1/blobs/:id', blobRoutes.baixar, { auth: 'user' }],
    ['DELETE', '/api/v1/blobs/:id', blobRoutes.apagar, { auth: 'user' }],

    // A pergunta da semana (§23): uma pergunta por email, a quem pedir.
    ['GET', '/api/v1/digest', digestRoutes.getDigest, { auth: 'user' }],
    ['PUT', '/api/v1/digest', digestRoutes.putDigest, { auth: 'user' }],

    // Importação de memórias (§24): ler o ficheiro, transcrever e dividir em rascunhos.
    ['POST', '/api/v1/import/extract', importRoutes.extrair, { auth: 'user', maxBodyBytes: importBodyBytes }],
    [
      'POST',
      '/api/v1/import/transcribe',
      importRoutes.transcrever,
      { auth: 'user', rate: 'importTranscribe', maxBodyBytes: importBodyBytes },
    ],
    ['POST', '/api/v1/import/structure', importRoutes.estruturar, { auth: 'user', rate: 'importStructure' }],

    // Perguntas de seguimento (§21): o texto vai no pedido e não fica guardado.
    ['POST', '/api/v1/follow-ups', seguimentoRoutes.sugerir, { auth: 'user', rate: 'followUp' }],

    // Colaboração à distância (§18): o autor cria links; quem colabora não tem conta.
    ['POST', '/api/v1/collab/links', collabRoutes.createLink, { auth: 'user' }],
    ['GET', '/api/v1/collab/links', collabRoutes.listLinks, { auth: 'user' }],
    ['DELETE', '/api/v1/collab/links/:id', collabRoutes.revokeLink, { auth: 'user' }],
    ['GET', '/api/v1/collab/links/:token', collabRoutes.publicLink, { rate: 'collabPublic' }],
    [
      'POST',
      '/api/v1/collab/links/:token/transcribe',
      collabRoutes.transcribePublic,
      { rate: 'collabTranscribe', maxBodyBytes: vozBodyBytes },
    ],
    [
      'POST',
      '/api/v1/collab/links/:token/submissions',
      collabRoutes.submit,
      { rate: 'collabSubmit', maxBodyBytes: collabBodyBytes },
    ],
    ['POST', '/api/v1/collab/links/:token/invites', collabRoutes.invite, { rate: 'collabInvite' }],
    ['GET', '/api/v1/collab/submissions', collabRoutes.listSubmissions, { auth: 'user' }],
    [
      'GET',
      '/api/v1/collab/submissions/:id/media',
      collabRoutes.submissionMedia,
      { auth: 'user' },
    ],
    [
      'POST',
      '/api/v1/collab/submissions/:id/review',
      collabRoutes.reviewSubmission,
      { auth: 'user', rate: 'collabReview' },
    ],

    // Ethical Will por email (§19): o autor sela no dispositivo, o destinatário abre o link.
    [
      'POST',
      '/api/v1/seals',
      sealRoutes.criar,
      { auth: 'user', rate: 'sealCreate', maxBodyBytes: 22 * 1024 * 1024 },
    ],
    ['GET', '/api/v1/seals', sealRoutes.listar, { auth: 'user' }],
    [
      'POST',
      '/api/v1/seals/:id/welcome',
      sealRoutes.reenviarBoasVindas,
      { auth: 'user', rate: 'sealResend' },
    ],
    ['DELETE', '/api/v1/seals/:id', sealRoutes.retirar, { auth: 'user' }],
    ['GET', '/api/v1/public/seals/:token', sealRoutes.publica, { rate: 'sealPublic' }],
    ['GET', '/api/v1/public/seals/:token/media', sealRoutes.midia, { rate: 'sealPublic' }],
    ['POST', '/api/v1/public/seals/:token/opened', sealRoutes.marcarAberta, { rate: 'sealPublic' }],
    ['POST', '/api/v1/admin/seals/deliver', sealRoutes.entregarAgora, { auth: 'admin' }],
  ];

  const routes = defs.map(([method, path, handler, opts]) => ({
    method,
    path,
    handler,
    opts: opts || {},
    ...compilePath(path),
  }));

  const readerRegex = /^\/book\/(sh_[A-Za-z0-9_]+)$/;

  function makeRateApplier(ctx) {
    return function applyRate(name, extra = null) {
      if (config.rateLimitDisabled) return;
      const rule = RATE_RULES[name];
      if (!rule) return;
      let key;
      if (rule.scope === 'email' || rule.scope === 'license') {
        key = `${name}:${extra ?? ''}`;
      } else if (rule.scope === 'ip+share') {
        key = `${name}:${ctx.ip}|${extra ?? ''}`;
      } else if (rule.scope === 'user') {
        key = `${name}:${ctx.user ? ctx.user.id : ctx.ip}`;
      } else {
        key = `${name}:${ctx.ip}${extra ? `:${extra}` : ''}`;
      }
      const res = limiter.check(key, rule.limit, rule.windowMs);
      ctx.rateHeaders = {
        'X-RateLimit-Limit': String(rule.limit),
        'X-RateLimit-Remaining': String(Math.max(0, res.remaining)),
        'X-RateLimit-Reset': String(res.resetSec),
      };
      if (!res.allowed) {
        throw errors.rateLimited(res.retryAfterSec);
      }
    };
  }

  function checkGlobalAuthRate(ctx) {
    if (config.rateLimitDisabled || !ctx.user) return;
    const byUser = limiter.check(`authed:${ctx.user.id}`, RATE_RULES.authed.limit, RATE_RULES.authed.windowMs);
    if (!byUser.allowed) throw errors.rateLimited(byUser.retryAfterSec);
    const byIp = limiter.check(`authedIp:${ctx.ip}`, RATE_RULES.authedIp.limit, RATE_RULES.authedIp.windowMs);
    if (!byIp.allowed) throw errors.rateLimited(byIp.retryAfterSec);
  }

  async function handleRoute(req, res, pathname, query, requestId) {
    // Página HTML do leitor (§7.7) fora de /api/v1.
    const readerMatch = req.method === 'GET' ? readerRegex.exec(pathname) : null;
    if (readerMatch) {
      const ctx = {
        req,
        res,
        config,
        db,
        keys,
        limiter,
        params: { shareId: readerMatch[1] },
        query,
        body: {},
        ip: clientIp(req, config),
        requestId,
        vida,
        sources,
        books,
        voz,
        conversa,
        seguimento,
        importar,
        ilustrar,
        mailer: mail,
      };
      ctx.quotas = () => quotasDe(ctx);
      ctx.applyRate = makeRateApplier(ctx);
      if (!config.rateLimitDisabled) {
        const r = limiter.check(`publicRead:${ctx.ip}`, RATE_RULES.publicRead.limit, RATE_RULES.publicRead.windowMs);
        if (!r.allowed) throw errors.rateLimited(r.retryAfterSec);
      }
      const result = await bookRoutes.readerPage(ctx);
      sendHtml(res, result.status, result.html, result.headers || {});
      return;
    }

    if (!pathname.startsWith('/api/v1/')) {
      throw errors.notFound();
    }

    const matches = routes.filter((r) => r.regex.test(pathname));
    const route = matches.find((r) => r.method === req.method);
    if (!route) {
      if (matches.length > 0) throw errors.methodNotAllowed();
      throw errors.notFound();
    }

    const match = route.regex.exec(pathname);
    const params = {};
    route.keys.forEach((key, i) => {
      params[key] = decodeURIComponent(match[i + 1]);
    });

    const bodyLimit =
      route.opts.maxBodyBytes && route.opts.maxBodyBytes > config.maxBodyBytes
        ? { ...config, maxBodyBytes: route.opts.maxBodyBytes }
        : config;
    // Um ficheiro cifrado (§28) chega em bytes, não em JSON.
    const bruto = ['POST', 'PUT', 'PATCH'].includes(req.method) && route.opts.rawBody;
    const body = bruto
      ? null
      : ['POST', 'PUT', 'PATCH'].includes(req.method)
        ? await readJsonBody(req, bodyLimit)
        : {};
    const bytes = bruto ? await readRawBody(req, bodyLimit) : null;

    const ctx = {
      req,
      res,
      config,
      bytes,
      db,
      keys,
      limiter,
      params,
      query,
      body,
      ip: clientIp(req, config),
      requestId,
      user: null,
      rateHeaders: {},
      vida,
      sources,
      books,
      voz,
      conversa,
      seguimento,
      importar,
      ilustrar,
      mailer: mail,
    };
    ctx.quotas = () => quotasDe(ctx);
    ctx.applyRate = makeRateApplier(ctx);

    if (route.opts.auth === 'user' || route.opts.auth === 'admin') {
      const user = authRoutes.getAuthUser(ctx);
      if (!user) throw errors.unauthorized();
      if (route.opts.auth === 'admin' && user.role !== 'admin') throw errors.forbidden();
      ctx.user = user;
      checkGlobalAuthRate(ctx);
    }

    if (route.opts.rate) {
      ctx.applyRate(route.opts.rate);
    }

    const result = await route.handler(ctx);
    const headers = {
      ...(ctx.rateHeaders || {}),
      ...(result.headers || {}),
    };
    if (result.file !== undefined) {
      sendFile(res, result.status ?? 200, result.file, headers);
    } else if (result.html !== undefined) {
      sendHtml(res, result.status ?? 200, result.html, headers);
    } else if ((result.status ?? 200) === 204) {
      sendNoContent(res, headers);
    } else {
      sendJson(res, result.status ?? 200, result.body ?? {}, headers);
    }
  }

  async function handle(req, res) {
    const requestIdIn = req.headers['x-request-id'];
    const requestId =
      typeof requestIdIn === 'string' && /^[A-Za-z0-9._-]{1,128}$/.test(requestIdIn)
        ? requestIdIn
        : crypto.randomUUID();

    securityHeaders(res, config);
    applyCors(req, res, config);
    res.setHeader('X-API-Version', config.apiVersion);
    res.setHeader('X-Request-Id', requestId);

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    try {
      const url = new URL(req.url || '/', 'http://localhost');
      let pathname = url.pathname;
      if (pathname.length > 1 && pathname.endsWith('/')) pathname = pathname.slice(0, -1);
      await handleRoute(req, res, pathname, url.searchParams, requestId);
    } catch (err) {
      if (!res.headersSent) {
        if (!(err instanceof ApiError) && config.nodeEnv !== 'test') {
          console.error('[erro interno]', err);
        }
        const safe = err instanceof ApiError ? err : errors.internal();
        sendError(res, safe);
      } else {
        res.end();
      }
    }
  }

  // Remover respostas de erro internas: garante que erros inesperados nunca vazam stack.
  return { handle, routes, limiter };
}
