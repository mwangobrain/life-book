import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { emptySnapshot } from '../../src/core/schema.js';
import { canonicalSnapshot } from '../../src/core/merge.js';
import { openDb } from '../../src/storage/db.js';
import { createRepository } from '../../src/storage/repository.js';
import { createSync } from '../../src/services/sync.js';
import { normalizeServerUrl } from '../../src/services/api.js';
import { createFakeServer } from '../helpers/fake-server.js';
import { memory } from '../helpers/fixtures.js';

const ACCOUNT = {
  server: 'https://api.exemplo.ao',
  email: 'ana@exemplo.ao',
  password: 'segredo-forte-123',
  passphrase: 'uma frase só minha',
};
let server;
let n = 0;

async function device(profileId, options = {}) {
  n += 1;
  const repo = createRepository(await openDb(`sync-${n}`));
  await repo.createAccount({ id: profileId, name: 'Ana' }, emptySnapshot());
  await repo.setDevice('machineId', `dev_${n}`);
  await repo.open(profileId);
  const sync = createSync(repo, profileId, {
    fetchFn: server.fetch,
    isOnline: () => true,
    ...options,
  });
  return { repo, sync };
}
const add = (d, id, extra) => d.repo.commit({ put: [['memories', memory(id, extra)]] });
const titles = (d) =>
  d.repo
    .all('memories')
    .map((m) => m.title)
    .sort();

async function pair() {
  const a = await device('pa');
  await add(a, 'x', { title: 'original' });
  await a.sync.connect({ ...ACCOUNT, create: true });
  const b = await device('pb');
  await b.sync.connect(ACCOUNT);
  return { a, b };
}

beforeEach(() => {
  server = createFakeServer();
});

describe('sincronização', () => {
  it('leva os dados a outro dispositivo, cifrados', async () => {
    const { a, b } = await pair();
    expect(a.sync.state().status).toBe('idle');
    expect(canonicalSnapshot(b.repo.snapshot())).toBe(canonicalSnapshot(a.repo.snapshot()));
    expect(a.repo.pendingCount()).toBe(0);
    const sent = JSON.stringify(server.puts);
    expect(sent).not.toContain('original');
    expect(sent).not.toContain(ACCOUNT.passphrase);
    expect(server.puts[0]).toMatchObject({
      baseVersion: 0,
      alg: 'AES-256-GCM',
      kdf: { algorithm: 'PBKDF2-HMAC-SHA256', iterations: 310000 },
    });
  });
  it('funde edições em registos diferentes', async () => {
    const { a, b } = await pair();
    await add(a, 'da', { title: 'de A' });
    await add(b, 'db', { title: 'de B' });
    await a.sync.now();
    await b.sync.now();
    await a.sync.now();
    expect(titles(a)).toEqual(['de A', 'de B', 'original']);
    expect(titles(b)).toEqual(titles(a));
  });
  it('conserva as duas versões do mesmo registo', async () => {
    const { a, b } = await pair();
    await add(a, 'x', { title: 'versão A' });
    await add(b, 'x', { title: 'versão B' });
    await a.sync.now();
    await b.sync.now();
    await a.sync.now();
    [a, b].forEach((d) => {
      expect(titles(d)).toEqual(['versão B']);
      expect(d.repo.all('conflicts').map((c) => c.record.title)).toEqual(['versão A']);
    });
  });
  it('propaga eliminações', async () => {
    const { a, b } = await pair();
    await a.repo.commit({ remove: [['memories', 'x']] });
    await a.sync.now();
    await b.sync.now();
    await a.sync.now();
    expect(titles(a)).toEqual([]);
    expect(titles(b)).toEqual([]);
  });
  it('recupera de um 409 a meio do envio', async () => {
    const { a, b } = await pair();
    await add(a, 'da', { title: 'de A' });
    await add(b, 'db', { title: 'de B' });
    server.beforePut = () => b.sync.now();
    await a.sync.now();
    expect(a.sync.state().status).toBe('idle');
    expect(titles(a)).toEqual(['de A', 'de B', 'original']);
  });
  it('não perde o que se escreve durante o envio', async () => {
    const { a, b } = await pair();
    await add(a, 'da');
    server.beforePut = () => add(a, 'da', { title: 'durante' });
    await a.sync.now();
    expect(a.repo.pendingCount()).toBe(1);
    await a.sync.now();
    await b.sync.now();
    expect(titles(b)).toContain('durante');
    expect(b.repo.all('conflicts')).toEqual([]);
  });
  it('sem servidor, guarda em fila e retoma', async () => {
    const { a } = await pair();
    server.down = true;
    await add(a, 'y');
    await a.sync.now();
    expect(a.sync.state().status).toBe('offline');
    expect(a.repo.pendingCount()).toBe(1);
    server.down = false;
    await a.sync.now();
    expect(a.sync.state().status).toBe('idle');
    expect(a.repo.pendingCount()).toBe(0);
  });
  it('renova a sessão expirada e termina quando já não pode', async () => {
    const { a } = await pair();
    server.expireAccess();
    await a.sync.now();
    expect(a.sync.state().status).toBe('idle');
    await a.repo.setDevice('sync:pa', {
      ...(await a.repo.device('sync:pa')),
      tokens: { accessToken: 'x', refreshToken: 'x' },
    });
    await a.sync.now();
    expect(a.sync.state().status).toBe('signed-out');
    expect(titles(a)).toEqual(['original']);
  });
  it('volta a ligar a conta só com email e palavra-passe, sem a frase-passe', async () => {
    const { a } = await pair();
    const antes = (await a.repo.device('sync:pa')).crypto;
    await a.repo.setDevice('sync:pa', { ...(await a.repo.device('sync:pa')), tokens: null });
    await a.sync.now();
    expect(a.sync.state().status).toBe('signed-out');
    await a.sync.connect({
      server: ACCOUNT.server,
      email: ACCOUNT.email,
      password: ACCOUNT.password,
    });
    expect(a.sync.state().status).toBe('idle');
    expect(titles(a)).toEqual(['original']);
    expect((await a.repo.device('sync:pa')).crypto.salt).toBe(antes.salt);
  });

  it('base do servidor apagada: diz o que fazer e retoma criando a conta de novo', async () => {
    const { a } = await pair();
    server.users.clear();
    server.expireAccess();
    await expect(
      a.sync.connect({ server: ACCOUNT.server, email: ACCOUNT.email, password: ACCOUNT.password }),
    ).rejects.toThrow('apaga a base em cada');
    await a.sync.connect({
      server: ACCOUNT.server,
      email: ACCOUNT.email,
      password: ACCOUNT.password,
      create: true,
    });
    expect(a.sync.state().status).toBe('idle');
    expect(titles(a)).toEqual(['original']);
    // A chave de cifra foi mantida: um dispositivo novo lê o que voltou a subir.
    const b = await device('pb2');
    await b.sync.connect(ACCOUNT);
    expect(titles(b)).toEqual(['original']);
  });
  it('recusa a frase-passe errada sem tocar nos dados', async () => {
    await pair();
    const c = await device('pc');
    await add(c, 'meu');
    await expect(
      c.sync.connect({ ...ACCOUNT, passphrase: 'outra frase qualquer' }),
    ).rejects.toThrow();
    expect(titles(c)).toEqual(['Título meu']);
    expect(c.sync.config()).toBe(null);
  });
  it('sem conta, não faz pedidos', async () => {
    const d = await device('pd', { fetchFn: () => expect.unreachable() });
    await d.sync.start();
    expect(d.sync.state().status).toBe('off');
  });
  it('só aceita HTTPS, exceto no próprio computador', () => {
    expect(normalizeServerUrl('https://a.ao/api/v1/')).toBe('https://a.ao');
    expect(normalizeServerUrl('http://127.0.0.1:8787')).toBe('http://127.0.0.1:8787');
    expect(() => normalizeServerUrl('http://a.ao')).toThrow('https');
    expect(() => normalizeServerUrl('abc')).toThrow('válido');
  });
});
