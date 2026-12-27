// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { describe, it, expect, vi } from 'vitest';
import { cifrarFicheiro, decifrarFicheiro, partesDe, BLOCO } from '../../src/core/blob-crypto.js';
import { createBlobSync } from '../../src/services/blob-sync.js';
import { deriveKey } from '../../src/core/crypto.js';

const chave = () => deriveKey('frase-passe-de-teste-longa', new Uint8Array(16), 1000);

const bytes = (n, valor = 7) => new Uint8Array(n).fill(valor);

describe('cifra de ficheiros (§28)', () => {
  it('um ficheiro pequeno volta igual', async () => {
    const key = await chave();
    const original = bytes(1000, 3);
    const cifrado = await cifrarFicheiro(original, key, 'img_1');
    expect(partesDe(cifrado)).toBe(1);
    const claro = await decifrarFicheiro(cifrado, key, 'img_1');
    expect(Buffer.from(claro).equals(Buffer.from(original))).toBe(true);
    // O que sobe não se parece com o original.
    expect(Buffer.from(cifrado).includes(Buffer.from(original))).toBe(false);
  });

  it('um ficheiro maior do que um bloco divide-se e volta inteiro', async () => {
    const key = await chave();
    const original = new Uint8Array(BLOCO + 5000).map((_, i) => i % 251);
    const cifrado = await cifrarFicheiro(original, key, 'video_1');
    expect(partesDe(cifrado)).toBe(2);
    const claro = await decifrarFicheiro(cifrado, key, 'video_1');
    expect(claro.length).toBe(original.length);
    expect(claro[0]).toBe(original[0]);
    expect(claro[original.length - 1]).toBe(original[original.length - 1]);
  });

  it('com outra chave, ou para outro ficheiro, não abre', async () => {
    const key = await chave();
    const outra = await deriveKey('outra-frase-passe-qualquer', new Uint8Array(16), 1000);
    const cifrado = await cifrarFicheiro(bytes(500), key, 'img_1');
    await expect(decifrarFicheiro(cifrado, outra, 'img_1')).rejects.toThrow();
    await expect(decifrarFicheiro(cifrado, key, 'img_2')).rejects.toThrow();
  });

  it('um contentor estragado é recusado sem rebentar', async () => {
    await expect(decifrarFicheiro(bytes(10), await chave(), 'x')).rejects.toThrow(
      /cifrado inválido/,
    );
  });
});

function repoFalso(iniciais = []) {
  const blobs = new Map(iniciais.map(([id, blob]) => [id, blob]));
  const ouvintes = new Set();
  return {
    blobs,
    all: () => [],
    blob: async (id) => blobs.get(id) || null,
    blobRecords: async () => [...blobs.keys()].map((id) => ({ id, type: blobs.get(id).type })),
    commit: async ({ putBlobs = [] } = {}) => {
      putBlobs.forEach(({ id, blob }) => blobs.set(id, blob));
    },
    silenciarBlobs: async (fn) => fn(),
    subscribe: (fn) => {
      ouvintes.add(fn);
      return () => ouvintes.delete(fn);
    },
  };
}

function nuvemFalsa() {
  const guardados = new Map();
  const cliente = {
    listBlobs: vi.fn(async () => ({
      blobs: [...guardados.keys()].map((id) => ({ id, bytes: guardados.get(id).length })),
      total: [...guardados.values()].reduce((s, b) => s + b.length, 0),
      limite: 100 * 1024 * 1024,
    })),
    putBlob: vi.fn(async (id, dados) => {
      guardados.set(id, dados);
      return {};
    }),
    getBlob: vi.fn(async (id) => new Blob([guardados.get(id)])),
  };
  return { guardados, cliente };
}

function syncFalso(cliente, key) {
  return {
    api: () => cliente,
    config: () => (key ? { crypto: { key } } : null),
  };
}

describe('sincronização de ficheiros', () => {
  it('sobe o que existe no dispositivo, cifrado', async () => {
    const key = await chave();
    const { guardados, cliente } = nuvemFalsa();
    const repo = repoFalso([['img_1', new Blob([bytes(300)])]]);
    const blobs = createBlobSync({ repo, sync: syncFalso(cliente, key) });

    const resumo = await blobs.resumo();
    expect(resumo.faltamEnviar).toBe(1);
    expect(await blobs.enviarFaltam()).toBe(1);
    expect(cliente.putBlob).toHaveBeenCalledTimes(1);
    const enviado = guardados.get('img_1');
    expect(enviado.length).toBeGreaterThan(300);
    // O que ficou no servidor abre com a mesma chave — e só com ela.
    const claro = await decifrarFicheiro(enviado, key, 'img_1');
    expect(claro.length).toBe(300);
  });

  it('traz para um dispositivo novo o que só existe no servidor', async () => {
    const key = await chave();
    const { guardados, cliente } = nuvemFalsa();
    guardados.set('foto_x', await cifrarFicheiro(bytes(200, 9), key, 'foto_x'));
    const repo = repoFalso([]);
    const blobs = createBlobSync({ repo, sync: syncFalso(cliente, key) });

    const resumo = await blobs.resumo();
    expect(resumo.faltamTrazer).toBe(1);
    expect(await blobs.trazerFaltam()).toBe(1);
    expect(repo.blobs.has('foto_x')).toBe(true);
    const claro = new Uint8Array(await repo.blobs.get('foto_x').arrayBuffer());
    expect(claro.length).toBe(200);
    expect(claro[0]).toBe(9);
  });

  it('sem chave de sincronização não há envio nenhum', async () => {
    const { cliente } = nuvemFalsa();
    const repo = repoFalso([['img_1', new Blob([bytes(10)])]]);
    const blobs = createBlobSync({ repo, sync: syncFalso(cliente, null) });
    expect(blobs.pronto()).toBe(false);
    const resumo = await blobs.resumo();
    expect(resumo.pronto).toBe(false);
    await expect(blobs.enviarFaltam()).rejects.toThrow(/Liga a conta/);
    expect(cliente.putBlob).not.toHaveBeenCalled();
  });

  it('um ficheiro que falha não impede os outros de subir', async () => {
    const key = await chave();
    const { cliente } = nuvemFalsa();
    const repo = repoFalso([
      ['bom_1', new Blob([bytes(50)])],
      ['mau_1', new Blob([bytes(60)])],
    ]);
    let vez = 0;
    cliente.putBlob = vi.fn(async (id) => {
      vez += 1;
      if (id === 'bom_1' && vez === 1) throw new Error('sem rede');
      return {};
    });
    const blobs = createBlobSync({ repo, sync: syncFalso(cliente, key) });
    const feitos = await blobs.enviarFaltam();
    expect(feitos).toBe(1);
    expect(cliente.putBlob).toHaveBeenCalledTimes(2);
  });
});
