// Livro Web público — contrato §7 (read-only, credenciais temporárias).
import crypto from 'node:crypto';
import { addSecondsIso, hashPassword, nowIso, randomId, signJwt, verifyJwt, verifyPassword } from '../crypto.js';
import { errors } from '../errors.js';
import { isIntInRange, isIsoDate, isNonEmptyString } from '../http.js';
import { requireUser } from './auth.js';

const MAX_SECTIONS_BYTES = 1024 * 1024;

function shareUrl(ctx, id) {
  const { req, config } = ctx;
  let proto = req.socket.encrypted ? 'https' : 'http';
  if (config.trustProxy && typeof req.headers['x-forwarded-proto'] === 'string') {
    proto = req.headers['x-forwarded-proto'].split(',')[0].trim();
  }
  const host = req.headers.host || `127.0.0.1:${config.port}`;
  return `${proto}://${host}/book/${id}`;
}

function publicShare(ctx, row, { password } = {}) {
  let sections = [];
  try {
    sections = JSON.parse(row.sections_json).map((s) => s.id);
  } catch {
    sections = [];
  }
  return {
    id: row.id,
    label: row.label,
    title: row.title,
    username: row.username,
    ...(password !== undefined ? { password } : {}),
    url: shareUrl(ctx, row.id),
    sections,
    expiresAt: row.expires_at,
    maxUnlocks: row.max_unlocks,
    unlockCount: row.unlock_count,
    createdAt: row.created_at,
    revokedAt: row.revoked_at,
  };
}

function validateSections(sections) {
  if (!Array.isArray(sections) || sections.length < 1 || sections.length > 40) {
    return 'Array de 1 a 40 secções.';
  }
  for (const s of sections) {
    if (!s || typeof s !== 'object' || Array.isArray(s)) return 'Cada secção deve ser um objeto.';
    if (!isNonEmptyString(s.id, 1, 64)) return 'sections[].id: 1–64 caracteres.';
    if (!isNonEmptyString(s.title, 1, 120)) return 'sections[].title: 1–120 caracteres.';
    if (!Array.isArray(s.blocks)) return 'sections[].blocks deve ser um array.';
    for (const b of s.blocks) {
      if (!b || typeof b !== 'object' || Array.isArray(b)) return 'Cada bloco deve ser um objeto JSON.';
    }
  }
  let serialized;
  try {
    serialized = JSON.stringify(sections);
  } catch {
    return 'Secções não serializáveis em JSON.';
  }
  if (Buffer.byteLength(serialized, 'utf8') > MAX_SECTIONS_BYTES) return 'Secções excedem 1 MiB.';
  return null;
}

function generateUsername(db) {
  for (let i = 0; i < 20; i += 1) {
    const candidate = `leitor-${crypto.randomBytes(2).toString('hex')}`;
    const exists = db.prepare('SELECT id FROM book_shares WHERE username = ?').get(candidate);
    if (!exists) return candidate;
  }
  return `leitor-${crypto.randomBytes(6).toString('hex')}`;
}

export async function createShare(ctx) {
  const user = requireUser(ctx);
  const { body, db } = ctx;
  const fields = {};

  if (!isNonEmptyString(body.label, 1, 120)) fields.label = '1–120 caracteres.';
  if (!isNonEmptyString(body.title, 1, 200)) fields.title = '1–200 caracteres.';
  if (!isIsoDate(body.expiresAt)) {
    fields.expiresAt = 'ISO-8601 obrigatório.';
  } else {
    const t = new Date(body.expiresAt).getTime();
    const now = Date.now();
    if (t <= now) fields.expiresAt = 'Deve ser no futuro.';
    else if (t > now + 365 * 24 * 60 * 60 * 1000) fields.expiresAt = 'Máximo 365 dias.';
  }
  const secErr = validateSections(body.sections);
  if (secErr) fields.sections = secErr;

  if (body.password !== undefined) {
    if (!isNonEmptyString(body.password, 8, 128)) fields.password = '8–128 caracteres.';
  }
  if (body.maxUnlocks !== undefined && body.maxUnlocks !== null) {
    if (!isIntInRange(body.maxUnlocks, 1, 1000)) fields.maxUnlocks = 'Inteiro 1–1000.';
  }
  if (Object.keys(fields).length) throw errors.validationError('Dados inválidos.', fields);

  const id = randomId('sh');
  const username = generateUsername(db);
  const password = body.password ?? crypto.randomBytes(15).toString('base64url');
  const passwordHash = await hashPassword(password);
  const createdAt = nowIso();
  const expiresAt = new Date(body.expiresAt).toISOString();

  db.prepare(
    `INSERT INTO book_shares (id, user_id, label, title, username, password_hash, expires_at, max_unlocks, unlock_count, revoked_at, created_at, sections_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?)`,
  ).run(
    id,
    user.id,
    body.label,
    body.title,
    username,
    passwordHash,
    expiresAt,
    body.maxUnlocks ?? null,
    createdAt,
    JSON.stringify(body.sections),
  );

  const row = db.prepare('SELECT * FROM book_shares WHERE id = ?').get(id);
  return { status: 201, body: { share: publicShare(ctx, row, { password }) } };
}

export async function listShares(ctx) {
  const user = requireUser(ctx);
  const rows = ctx.db
    .prepare('SELECT * FROM book_shares WHERE user_id = ? ORDER BY created_at DESC')
    .all(user.id);
  return { status: 200, body: { shares: rows.map((r) => publicShare(ctx, r)) } };
}

export async function patchShare(ctx) {
  const user = requireUser(ctx);
  const { body, db, params } = ctx;
  const row = db.prepare('SELECT * FROM book_shares WHERE id = ? AND user_id = ?').get(params.id, user.id);
  if (!row) throw errors.notFound('Partilha não encontrada.');
  if (row.revoked_at) throw errors.shareExpired('Partilha revogada.');

  const fields = {};
  const sets = [];
  const values = [];
  if (body.expiresAt !== undefined) {
    if (!isIsoDate(body.expiresAt)) fields.expiresAt = 'ISO-8601.';
    else {
      const t = new Date(body.expiresAt).getTime();
      if (t <= Date.now()) fields.expiresAt = 'Deve ser no futuro.';
      else if (t > Date.now() + 365 * 24 * 60 * 60 * 1000) fields.expiresAt = 'Máximo 365 dias.';
      else {
        sets.push('expires_at = ?');
        values.push(new Date(body.expiresAt).toISOString());
      }
    }
  }
  if (body.label !== undefined) {
    if (!isNonEmptyString(body.label, 1, 120)) fields.label = '1–120 caracteres.';
    else {
      sets.push('label = ?');
      values.push(body.label);
    }
  }
  if (body.maxUnlocks !== undefined) {
    if (body.maxUnlocks !== null && !isIntInRange(body.maxUnlocks, 1, 1000)) fields.maxUnlocks = 'Inteiro 1–1000.';
    else {
      sets.push('max_unlocks = ?');
      values.push(body.maxUnlocks);
    }
  }
  if (Object.keys(fields).length) throw errors.validationError('Dados inválidos.', fields);
  if (sets.length) {
    values.push(row.id);
    db.prepare(`UPDATE book_shares SET ${sets.join(', ')} WHERE id = ?`).run(...values);
  }
  const updated = db.prepare('SELECT * FROM book_shares WHERE id = ?').get(row.id);
  return { status: 200, body: { share: publicShare(ctx, updated) } };
}

export async function revokeShare(ctx) {
  const user = requireUser(ctx);
  const { db, params } = ctx;
  const row = db.prepare('SELECT id FROM book_shares WHERE id = ? AND user_id = ?').get(params.id, user.id);
  if (!row) throw errors.notFound('Partilha não encontrada.');
  db.prepare('UPDATE book_shares SET revoked_at = ? WHERE id = ?').run(nowIso(), row.id);
  return { status: 204 };
}

function checkShareUsable(row) {
  if (!row || row.revoked_at) throw errors.shareExpired();
  if (new Date(row.expires_at).getTime() <= Date.now()) throw errors.shareExpired();
  if (row.max_unlocks !== null && row.unlock_count >= row.max_unlocks) {
    throw errors.shareExpired('Limite de aberturas atingido.');
  }
}

export async function unlockShare(ctx) {
  const { body, db, params, config } = ctx;
  ctx.applyRate('bookUnlock', params.shareId);

  const fields = {};
  if (!isNonEmptyString(body.username, 1, 64)) fields.username = 'Obrigatório.';
  if (!isNonEmptyString(body.password, 1, 128)) fields.password = 'Obrigatória.';
  if (Object.keys(fields).length) throw errors.validationError('Dados inválidos.', fields);

  const row = db.prepare('SELECT * FROM book_shares WHERE id = ?').get(params.shareId);
  if (!row) throw errors.notFound('Partilha não encontrada.');

  if (body.username !== row.username) throw errors.invalidCredentials();

  checkShareUsable(row);

  const ok = await verifyPassword(row.password_hash, body.password);
  if (!ok) throw errors.invalidCredentials();

  db.prepare('UPDATE book_shares SET unlock_count = unlock_count + 1 WHERE id = ?').run(row.id);

  const shareRemainingSec = Math.floor((new Date(row.expires_at).getTime() - Date.now()) / 1000);
  const ttl = Math.max(1, Math.min(config.bookTokenTtlSec, shareRemainingSec));
  const { token, exp } = signJwt(
    { sub: 'book-reader', scope: 'book', shareId: row.id },
    config.jwtSecret,
    ttl,
    'book',
  );
  return {
    status: 200,
    body: {
      token,
      tokenType: 'Bearer',
      expiresAt: new Date(exp * 1000).toISOString(),
      expiresIn: ttl,
    },
  };
}

export async function getPublicContent(ctx) {
  const { req, db, params, config } = ctx;
  const header = req.headers.authorization || '';
  const m = /^Bearer\s+(.+)$/i.exec(header);
  const payload = m ? verifyJwt(m[1].trim(), config.jwtSecret) : null;
  if (!payload || payload.scope !== 'book' || payload.typ !== 'book' || payload.shareId !== params.shareId) {
    throw errors.unauthorized();
  }
  const row = db.prepare('SELECT * FROM book_shares WHERE id = ?').get(params.shareId);
  if (!row || row.revoked_at || new Date(row.expires_at).getTime() <= Date.now()) {
    throw errors.shareExpired();
  }
  let sections = [];
  try {
    sections = JSON.parse(row.sections_json);
  } catch {
    sections = [];
  }
  return {
    status: 200,
    headers: {
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    },
    body: {
      book: {
        title: row.title,
        sections,
        readOnly: true,
        generatedAt: nowIso(),
        expiresAt: row.expires_at,
      },
    },
  };
}

// ---------- página do leitor (§7.7) ----------

export function readerPageHtml(shareId) {
  const safeId = JSON.stringify(shareId).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="pt">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>O Livro Vivo — leitura</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: Georgia, 'Times New Roman', serif; background: #f6f1e7; color: #2b2420; }
  main { max-width: 720px; margin: 0 auto; padding: 32px 20px 64px; }
  h1 { font-size: 1.8rem; margin: 0 0 8px; }
  p.hint { color: #6b5d52; margin-top: 0; }
  form, .panel { background: #fffdf8; border: 1px solid #e2d6c3; border-radius: 12px; padding: 20px; }
  label { display: block; margin: 12px 0 4px; font-size: .95rem; }
  input, button { font: inherit; }
  input { width: 100%; padding: 10px 12px; border: 1px solid #c9b99f; border-radius: 8px; background: #fff; }
  button { margin-top: 16px; padding: 10px 18px; border: 0; border-radius: 8px; background: #3f5b45; color: #fff; cursor: pointer; }
  button:disabled { opacity: .6; cursor: default; }
  .error { color: #8a2c24; margin-top: 12px; }
  article { background: #fffdf8; border: 1px solid #e2d6c3; border-radius: 12px; padding: 24px; margin-top: 20px; }
  article h2 { font-size: 1.3rem; margin: 24px 0 8px; }
  article h2:first-child { margin-top: 0; }
  article p { line-height: 1.65; margin: 0 0 12px; }
  .wm { position: fixed; inset: 0; pointer-events: none; display: flex; align-items: center; justify-content: center;
        font-family: system-ui, sans-serif; font-size: 22px; color: rgba(43, 36, 32, .08); letter-spacing: .08em;
        transform: rotate(-24deg); user-select: none; z-index: 10; text-align: center; }
  .no-select, body { -webkit-user-select: none; user-select: none; }
  @media print { body * { display: none !important; } body::after { content: 'Leitura protegida — impressão desativada.'; display: block !important; } }
</style>
</head>
<body>
<main>
  <h1 id="book-title">O Livro Vivo</h1>
  <p class="hint">Leitura protegida, só de leitura. As credenciais são temporárias.</p>

  <form id="unlock-form" class="panel" autocomplete="off">
    <label for="username">Utilizador</label>
    <input id="username" name="username" required maxlength="64" autocapitalize="none">
    <label for="password">Palavra-passe</label>
    <input id="password" name="password" type="password" required maxlength="128">
    <button id="unlock-btn" type="submit">Abrir livro</button>
    <p id="error" class="error" role="alert" hidden></p>
  </form>

  <div id="reader" hidden>
    <article id="content" class="no-select" aria-live="polite"></article>
  </div>
</main>
<div id="watermark" class="wm" aria-hidden="true"></div>
<script>
(function () {
  'use strict';
  var SHARE_ID = ${safeId};
  var form = document.getElementById('unlock-form');
  var errEl = document.getElementById('error');
  var reader = document.getElementById('reader');
  var content = document.getElementById('content');
  var titleEl = document.getElementById('book-title');
  var wm = document.getElementById('watermark');
  var btn = document.getElementById('unlock-btn');
  var token = null;

  function showError(msg) { errEl.textContent = msg; errEl.hidden = false; }
  function clearError() { errEl.hidden = true; errEl.textContent = ''; }

  function renderBook(book) {
    while (content.firstChild) content.removeChild(content.firstChild);
    titleEl.textContent = book.title;
    (book.sections || []).forEach(function (sec) {
      var h = document.createElement('h2');
      h.textContent = sec.title;
      content.appendChild(h);
      (sec.blocks || []).forEach(function (block) {
        if (!block || typeof block !== 'object') return;
        if (typeof block.text === 'string') {
          var p = document.createElement('p');
          p.textContent = block.text;
          content.appendChild(p);
        }
      });
    });
    var stamp = new Date().toLocaleString('pt-PT');
    wm.textContent = 'Leitura de ' + stamp;
    wm.dataset.stamp = stamp;
  }

  function loadContent() {
    return fetch('/api/v1/book/public/' + encodeURIComponent(SHARE_ID) + '/content', {
      headers: { Authorization: 'Bearer ' + token },
      cache: 'no-store'
    }).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok) throw new Error((data && data.error && data.error.message) || 'Falha ao carregar.');
        return data.book;
      });
    }).then(function (book) {
      renderBook(book);
      form.hidden = true;
      reader.hidden = false;
    });
  }

  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    clearError();
    btn.disabled = true;
    fetch('/api/v1/book/public/' + encodeURIComponent(SHARE_ID) + '/unlock', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: document.getElementById('username').value.trim(),
        password: document.getElementById('password').value
      })
    }).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok) throw new Error((data && data.error && data.error.message) || 'Credenciais inválidas.');
        token = data.token;
        return loadContent();
      });
    }).catch(function (err) {
      showError(err && err.message ? err.message : 'Credenciais inválidas.');
    }).then(function () { btn.disabled = false; });
  });

  document.addEventListener('keydown', function (ev) {
    var key = (ev.key || '').toLowerCase();
    if ((ev.ctrlKey || ev.metaKey) && (key === 'p' || key === 's')) {
      ev.preventDefault();
      return false;
    }
  });
  window.addEventListener('beforeprint', function () { wm.style.display = 'none'; });
  window.addEventListener('afterprint', function () { wm.style.display = ''; });
})();
</script>
</body>
</html>`;
}

export function readerPage(ctx) {
  const { db, params } = ctx;
  // Partilha inexistente devolve a mesma página (sem revelar existência); o unlock falha.
  void db.prepare('SELECT id FROM book_shares WHERE id = ?').get(params.shareId);
  return {
    status: 200,
    html: readerPageHtml(params.shareId),
    headers: {
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy':
        "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    },
  };
}
