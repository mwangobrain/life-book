import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { readSignedCode, licenceState } from '../../src/core/licence.js';
import { verifyLicence, recheckLicence } from '../../src/services/licence.js';
import { openDb } from '../../src/storage/db.js';
import { createRepository } from '../../src/storage/repository.js';
import { createFakeServer } from '../helpers/fake-server.js';

const URL_ = 'https://api.exemplo.ao';
let server;
let repo;
let n = 0;
beforeEach(async () => {
  n += 1;
  server = createFakeServer();
  repo = createRepository(await openDb(`lic-${n}`));
  await repo.setDevice('machineId', 'dev_1');
});
const verify = (code, pinnedKey = server.publicKey) =>
  verifyLicence(repo, { code, server: URL_ }, { fetchFn: server.fetch, pinnedKey });
const state = async () => licenceState(await repo.device('licence'), 'dev_1');

describe('licença assinada', () => {
  it('confirma a assinatura no dispositivo e recusa adulterações', async () => {
    const code = server.issueLicence();
    expect(await readSignedCode(code, server.publicKey)).toMatchObject({ plan: 'lifetime' });
    const [p, , s] = code.split('.');
    const forged = Buffer.from('{"v":1,"id":"x","plan":"lifetime","exp":null}').toString(
      'base64url',
    );
    expect(await readSignedCode(`${p}.${forged}.${s}`, server.publicKey)).toBe(null);
    expect(await readSignedCode(code, createFakeServer().publicKey)).toBe(null);
  });
  it('ativa com rede, com chave fixada ou obtida do servidor', async () => {
    await verify(server.issueLicence());
    expect(await state()).toBe('verified');
    await repo.setDevice('licence', null);
    await verify(server.issueLicence(), '');
    expect(await state()).toBe('verified');
  });
  it('sem rede, um código autêntico fica por ativar e um falso é recusado', async () => {
    const code = server.issueLicence();
    server.down = true;
    await verify(code);
    expect(await state()).toBe('signed');
    await expect(verify(`${code}AA`)).rejects.toThrow('autêntico');
    server.down = false;
    await recheckLicence(repo, { fetchFn: server.fetch, pinnedKey: server.publicKey });
    expect(await state()).toBe('verified');
  });
  it('aplica revogações na ligação seguinte; uma falha de rede não muda nada', async () => {
    const code = server.issueLicence();
    await verify(code);
    const old = {
      ...(await repo.device('licence')),
      verifiedAt: new Date(Date.now() - 2 * 864e5).toISOString(),
    };
    await repo.setDevice('licence', old);
    const options = { fetchFn: server.fetch, pinnedKey: server.publicKey };
    server.down = true;
    await recheckLicence(repo, options);
    expect(await state()).toBe('verified');
    server.down = false;
    server.licences.get(code).revoked = true;
    await recheckLicence(repo, options);
    expect(await state()).toBe('invalid');
  });
  it('expira offline pela data do código', async () => {
    const code = server.issueLicence({ exp: 1000 });
    server.down = true;
    await verify(code);
    expect(await state()).toBe('expired');
  });
});
