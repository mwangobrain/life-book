/**
 * Adapter do cliente contra o servidor real: `npm run test:server -- ../server`.
 * Usa os módulos do cliente em Node, com IndexedDB simulado.
 */
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { emptySnapshot } from '../../src/core/schema.js';
import { canonicalSnapshot } from '../../src/core/merge.js';
import { openDb } from '../../src/storage/db.js';
import { createRepository } from '../../src/storage/repository.js';
import { createSync } from '../../src/services/sync.js';
import { verifyLicence } from '../../src/services/licence.js';
import { memory } from '../helpers/fixtures.js';

const dir = resolve(process.argv[2] || '../server');
const data = await mkdtemp(join(tmpdir(), 'livro-server-'));
const port = 18787;
const url = `http://127.0.0.1:${port}`;
const ADMIN = { email: 'admin@exemplo.ao', password: 'admin-segredo-123' };
const child = spawn(process.execPath, ['src/server.js'], {
  cwd: dir,
  stdio: ['ignore', 'ignore', 'inherit'],
  env: {
    ...process.env,
    NODE_ENV: 'development',
    PORT: String(port),
    HOST: '127.0.0.1',
    DB_PATH: join(data, 'db.sqlite'),
    LICENSE_PRIVATE_KEY_PATH: '',
    JWT_SECRET: 'x'.repeat(48),
    ADMIN_EMAIL: ADMIN.email,
    ADMIN_PASSWORD: ADMIN.password,
  },
});
const call = async (method, path, body, token) => {
  const res = await fetch(`${url}/api/v1${path}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body && JSON.stringify(body),
  });
  const json = res.status === 204 ? null : await res.json();
  assert.ok(res.ok, `${method} ${path}: ${res.status} ${JSON.stringify(json)}`);
  return json;
};
const ok = (text) => console.log(`ok    ${text}`);

async function device(id) {
  const repo = createRepository(await openDb(`real-${id}`));
  await repo.createAccount({ id, name: 'Ana' }, emptySnapshot());
  await repo.setDevice('machineId', `dev_${id}`);
  await repo.open(id);
  return { repo, sync: createSync(repo, id, { isOnline: () => true }) };
}
const write = (d, id, title) => d.repo.commit({ put: [['memories', memory(id, { title })]] });
const account = {
  server: url,
  email: 'ana@exemplo.ao',
  password: 'segredo-forte-123',
  passphrase: 'uma frase só minha',
};

try {
  for (let i = 0; ; i += 1) {
    try {
      await call('GET', '/health');
      break;
    } catch (error) {
      if (i > 50) throw error;
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  const [a, b] = [await device('a'), await device('b')];
  await write(a, 'x', 'original');
  await a.sync.connect({ ...account, create: true, displayName: 'Ana' });
  await b.sync.connect(account);
  assert.equal(canonicalSnapshot(a.repo.snapshot()), canonicalSnapshot(b.repo.snapshot()));
  ok('registo, login e snapshot cifrado');

  await write(a, 'x', 'versão A');
  await write(b, 'x', 'versão B');
  await write(b, 'y', 'só B');
  await Promise.all([a.sync.now(), b.sync.now()]);
  await a.sync.now();
  await b.sync.now();
  await a.sync.now();
  assert.equal(canonicalSnapshot(a.repo.snapshot()), canonicalSnapshot(b.repo.snapshot()));
  assert.equal(a.repo.all('memories').length, 2);
  assert.equal(a.repo.all('conflicts').length, 1);
  ok('edições em conflito: 409, fusão e versão preterida guardada');

  const config = await a.repo.device('sync:a');
  await a.repo.setDevice('sync:a', { ...config, tokens: { ...config.tokens, accessToken: 'x' } });
  await a.sync.now();
  assert.equal(a.sync.state().status, 'idle');
  ok('renovação da sessão');

  const admin = (await call('POST', '/auth/login', ADMIN)).accessToken;
  const { licenses } = await call(
    'POST',
    '/admin/licenses',
    { plan: 'lifetime', maxDevices: 1, expiresAt: null },
    admin,
  );
  const input = { code: licenses[0].code, server: url };
  assert.equal((await verifyLicence(a.repo, input)).status, 'verified');
  await assert.rejects(verifyLicence(b.repo, input));
  assert.equal((await b.repo.device('licence')).status, 'invalid');
  await call('PATCH', `/admin/licenses/${licenses[0].id}`, { status: 'revoked' }, admin);
  await assert.rejects(verifyLicence(a.repo, input));
  assert.equal((await a.repo.device('licence')).status, 'invalid');
  ok('licença assinada: ativação, limite de dispositivos e revogação');

  const api = a.sync.api();
  const sections = [
    {
      id: 'cap-1',
      title: 'I',
      blocks: [
        { type: 'heading', text: 'T' },
        { type: 'paragraph', text: 'P' },
      ],
    },
  ];
  const expiresAt = new Date(Date.now() + 864e5).toISOString();
  const share = await api.createShare({ label: 'Tio', title: 'Livro', expiresAt, sections });
  const open = { username: share.username, password: share.password };
  const { token } = await call('POST', `/book/public/${share.id}/unlock`, open);
  const { book } = await call('GET', `/book/public/${share.id}/content`, null, token);
  assert.deepEqual(book.sections, sections);
  await api.revokeShare(share.id);
  await assert.rejects(call('GET', `/book/public/${share.id}/content`, null, token));
  assert.ok((await api.listShares())[0].revokedAt);
  ok('Livro Web: publicar, ler e revogar');
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  child.kill();
  setTimeout(() => process.exit(), 200);
}
