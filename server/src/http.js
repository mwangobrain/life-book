// Helpers HTTP: respostas JSON, CORS, cabeçalhos de segurança, leitura de corpo e validação.
import { ApiError, errors } from './errors.js';

export function securityHeaders(res, config) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (config.trustProxy) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
}

export function applyCors(req, res, config) {
  const origin = req.headers.origin;
  if (origin && config.corsOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Request-Id, X-Client-Version');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Max-Age', '600');
    res.setHeader('Access-Control-Expose-Headers', 'X-API-Version, X-Request-Id, Retry-After');
  }
}

export function sendJson(res, status, body, extraHeaders = {}) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    ...extraHeaders,
  });
  res.end(text);
}

export function sendNoContent(res, extraHeaders = {}) {
  res.writeHead(204, extraHeaders);
  res.end();
}

export function sendHtml(res, status, html, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': Buffer.byteLength(html),
    ...extraHeaders,
  });
  res.end(html);
}

/** Resposta binária (ex.: comprovativo de pagamento) — nunca em cache. */
export function sendFile(res, status, file, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': file.contentType || 'application/octet-stream',
    'Content-Length': file.data.length,
    'Content-Disposition': `attachment; filename="${String(file.filename || 'ficheiro').replace(/[^\w.\- ]/g, '_')}"`,
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(file.data);
}

export function sendError(res, err) {
  const apiErr = err instanceof ApiError ? err : errors.internal();
  const body = {
    error: {
      code: apiErr.code,
      message: apiErr.message,
      ...(apiErr.details ? { details: apiErr.details } : {}),
    },
  };
  sendJson(res, apiErr.status, body, apiErr.headers);
}

export function clientIp(req, config) {
  if (config.trustProxy) {
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff.length > 0) {
      return xff.split(',')[0].trim();
    }
  }
  return req.socket.remoteAddress || 'unknown';
}

export async function readJsonBody(req, config) {
  const method = req.method || 'GET';
  const hasBody = !['GET', 'HEAD', 'OPTIONS'].includes(method);
  if (!hasBody) return {};

  const contentType = String(req.headers['content-type'] || '').toLowerCase();
  const declared = Number.parseInt(req.headers['content-length'] || '', 10);

  // POST sem corpo (ex.: reissue-code) pode não trazer Content-Type.
  if (!contentType && Number.isFinite(declared) && declared === 0) return {};
  if (!contentType.startsWith('application/json')) {
    throw errors.unsupportedMediaType();
  }
  if (Number.isFinite(declared) && declared > config.maxBodyBytes) {
    req.resume();
    throw errors.payloadTooLarge();
  }

  const chunks = [];
  let size = 0;
  let over = false;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > config.maxBodyBytes) {
      over = true;
      break;
    }
    chunks.push(chunk);
  }
  if (over) {
    req.destroy();
    throw errors.payloadTooLarge();
  }
  if (size === 0) return {};
  let parsed;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw errors.invalidRequest('JSON malformado.');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw errors.invalidRequest('O corpo deve ser um objeto JSON.');
  }
  return parsed;
}

/** Corpo binário (ficheiros cifrados dos utilizadores, §28): sem JSON, até ao limite. */
export async function readRawBody(req, config) {
  const declared = Number.parseInt(req.headers['content-length'] || '', 10);
  if (Number.isFinite(declared) && declared > config.maxBodyBytes) {
    req.resume();
    throw errors.payloadTooLarge();
  }
  const chunks = [];
  let size = 0;
  let over = false;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > config.maxBodyBytes) {
      over = true;
      break;
    }
    chunks.push(chunk);
  }
  if (over) {
    req.destroy();
    throw errors.payloadTooLarge();
  }
  return Buffer.concat(chunks);
}

// ---------- validação ----------

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function isEmail(value) {
  return typeof value === 'string' && value.length <= 254 && EMAIL_RE.test(value);
}

export function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}

export function isIsoDate(value) {
  if (typeof value !== 'string') return false;
  const t = Date.parse(value);
  return Number.isFinite(t);
}

export function isNonEmptyString(value, min = 1, max = 1000) {
  return typeof value === 'string' && value.length >= min && value.length <= max;
}

export function isIntInRange(value, min, max) {
  return Number.isInteger(value) && value >= min && value <= max;
}

export function parseBool(v, fallback = false) {
  if (v === undefined) return fallback;
  return v === '1' || v === 'true' || v === true;
}
