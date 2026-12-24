import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import {
  sealText,
  openText,
  createPasswordRecord,
  verifyPassword,
  toBase64,
  fromBase64,
  ITERATIONS,
} from '../../src/core/crypto.js';
import { sealMessage, openSeal, isBeforeOpenDate } from '../../src/core/seals.js';
import { cleanRecord, cleanSnapshot } from '../../src/core/schema.js';

const FAST = 1000;
const input = {
  kind: 'ethical-will',
  recipient: 'Luísa',
  openDate: '2030-01-01',
  content: 'Sejam bons uns para os outros. ❤',
  password: 'quatro palavras bem escolhidas',
  sealedBy: 'Ana',
};
const flip = (b64) => {
  const bytes = fromBase64(b64);
  bytes[0] ^= 1;
  return toBase64(bytes);
};

describe('envelope selado', () => {
  it('abre com a palavra-passe certa e recusa a errada', async () => {
    const seal = await sealMessage(input, new Date(), FAST);
    expect(await openSeal(seal, input.password)).toBe(input.content);
    await expect(openSeal(seal, 'outra palavra')).rejects.toThrow('Palavra-passe errada');
  });
  it('não guarda texto nem palavra-passe', async () => {
    const stored = JSON.stringify(await sealMessage(input, new Date(), FAST));
    expect(stored).not.toContain('Sejam');
    expect(stored).not.toContain('quatro');
  });
  it.each(['recipient', 'openDate', 'sealedAt', 'sealedBy', 'kind'])(
    'deteta a troca de %s',
    async (key) => {
      const seal = await sealMessage(input, new Date(), FAST);
      await expect(openSeal({ ...seal, [key]: 'x' }, input.password)).rejects.toThrow();
    },
  );
  it.each(['ct', 'iv', 'salt'])('deteta um byte alterado em %s', async (key) => {
    const seal = await sealMessage(input, new Date(), FAST);
    const envelope = { ...seal.envelope, [key]: flip(seal.envelope[key]) };
    await expect(openSeal({ ...seal, envelope }, input.password)).rejects.toThrow();
  });
  it('usa por omissão pelo menos 310 000 iterações e sal e IV novos', async () => {
    const [a, b] = [await sealText('x', 'p'), await sealText('x', 'p')];
    expect(a.iterations).toBe(ITERATIONS);
    expect(ITERATIONS).toBeGreaterThanOrEqual(310000);
    expect(a.salt).not.toBe(b.salt);
    expect(a.iv).not.toBe(b.iv);
    expect(fromBase64(a.iv)).toHaveLength(12);
  });
  it('recusa iterações absurdas em vez de bloquear', async () => {
    const e = await sealText('x', 'p', '', FAST);
    await expect(openText({ ...e, iterations: 1e12 }, 'p')).rejects.toThrow('desconhecido');
  });
  it('exige palavra-passe com 8 caracteres e conhece a data pedida', async () => {
    await expect(sealMessage({ ...input, password: 'curta' })).rejects.toThrow('8 caracteres');
    expect(isBeforeOpenDate(input, new Date('2029-12-31T12:00:00'))).toBe(true);
    expect(isBeforeOpenDate(input, new Date('2030-01-01T12:00:00'))).toBe(false);
  });
  it('sobrevive à validação de cópias sem alterar o texto autenticado', async () => {
    const seal = await sealMessage({ ...input, sealedBy: ' Ana ' }, new Date(), FAST);
    expect(await openSeal(cleanRecord('seals', seal), input.password)).toBe(input.content);
  });
});

describe('palavra-passe de entrada', () => {
  it('confirma e recusa', async () => {
    const record = await createPasswordRecord('segredo', FAST);
    expect(await verifyPassword('segredo', record)).toEqual({ ok: true, needsUpgrade: false });
    expect((await verifyPassword('Segredo', record)).ok).toBe(false);
  });
  it('não partilha chave com o envelope, mesmo com a mesma palavra-passe e sal', async () => {
    const record = await createPasswordRecord('segredo', FAST);
    const envelope = await sealText('texto', 'segredo', '', FAST);
    const raw = await crypto.subtle.importKey(
      'raw',
      Buffer.from(record.passwordHash, 'hex'),
      'AES-GCM',
      false,
      ['decrypt'],
    );
    const attempt = crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64(envelope.iv) },
      raw,
      fromBase64(envelope.ct),
    );
    await expect(attempt).rejects.toThrow();
  });
  it('aceita os hashes SHA-256 da v1 e pede atualização', async () => {
    const legacy = (text) => ({
      passwordSalt: '00ff',
      passwordHash: createHash('sha256').update(text).digest('hex'),
    });
    expect(await verifyPassword('segredo', legacy('00ffsegredo'))).toEqual({
      ok: true,
      needsUpgrade: true,
    });
    expect((await verifyPassword('segredo', legacy('segredo00ff'))).ok).toBe(true);
    expect((await verifyPassword('errada', legacy('00ffsegredo'))).ok).toBe(false);
  });
});

describe('validação do que vem de fora', () => {
  it('descarta campos desconhecidos e recusa tipos errados', () => {
    const m = {
      id: 'm1',
      stage: 'adulto',
      title: 'T',
      narrative: 'N',
      extra: 1,
      emotions: ['alegria', 'x'],
    };
    const clean = cleanRecord('memories', m);
    expect(clean).not.toHaveProperty('extra');
    expect(clean.emotions).toEqual(['alegria']);
    expect(() => cleanRecord('memories', { ...m, title: {} })).toThrow('memories');
    expect(() => cleanRecord('memories', { ...m, stage: 'x' })).toThrow();
    expect(() => cleanRecord('memories', { ...m, id: '<b>' })).toThrow();
  });
  it('recusa versões futuras', () => {
    expect(() => cleanSnapshot({ schemaVersion: 99 })).toThrow('mais recente');
    expect(() => cleanSnapshot({})).toThrow('versão');
    expect(cleanSnapshot({ schemaVersion: 2 }).memories).toEqual([]);
  });
});
