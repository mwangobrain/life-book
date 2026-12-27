// Utilitário de testes — arranca o servidor real em porta efémera com BD temporária.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildServer } from '../src/server.js';

export async function startTestServer(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'livro-vivo-test-'));
  const built = await buildServer({
    nodeEnv: 'test',
    dataDir: dir,
    dbPath: path.join(dir, 'test.sqlite'),
    licensePrivateKeyPath: path.join(dir, 'keys', 'license-private.pem'),
    comprovativosDir: path.join(dir, 'comprovativos'),
    jwtSecret: 'test-secret-com-pelo-menos-32-caracteres-000',
    rateLimitDisabled: true,
    ...overrides,
  });
  await new Promise((resolve) => built.server.listen(0, '127.0.0.1', resolve));
  const { port } = built.server.address();
  const origin = `http://127.0.0.1:${port}`;
  const base = `${origin}/api/v1`;

  async function request(
    method,
    urlPath,
    { token, body, headers = {}, raw = false, bytes = false, baseUrl = base } = {},
  ) {
    const finalHeaders = { ...headers };
    if (token) finalHeaders.Authorization = `Bearer ${token}`;
    let payload;
    if (body !== undefined) {
      if (Buffer.isBuffer(body) || body instanceof Uint8Array) {
        payload = body;
        if (!finalHeaders['Content-Type']) {
          finalHeaders['Content-Type'] = 'application/octet-stream';
        }
      } else if (typeof body === 'string') {
        payload = body;
        if (!finalHeaders['Content-Type']) finalHeaders['Content-Type'] = 'application/json';
      } else {
        payload = JSON.stringify(body);
        finalHeaders['Content-Type'] = 'application/json';
      }
    }
    const res = await fetch(`${baseUrl}${urlPath}`, { method, headers: finalHeaders, body: payload });
    if (raw) return res;
    if (bytes) {
      return { status: res.status, headers: res.headers, bytes: Buffer.from(await res.arrayBuffer()) };
    }
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, headers: res.headers, body: json, text };
  }

  async function stop() {
    await new Promise((resolve) => built.server.close(resolve));
    try {
      built.db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }

  return { ...built, origin, base, request, stop };
}

export async function registerUser(srv, email = 'ana@exemplo.ao', password = 'segredo-forte-123') {
  const r = await srv.request('POST', '/auth/register', { body: { email, password, displayName: 'Ana' } });
  if (r.status !== 201) throw new Error(`registar falhou: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
}

export async function loginUser(srv, email, password) {
  const r = await srv.request('POST', '/auth/login', { body: { email, password } });
  if (r.status !== 200) throw new Error(`login falhou: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
}
