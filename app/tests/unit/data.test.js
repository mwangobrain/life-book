import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { mergeSnapshots, canonicalSnapshot, restoreSnapshot } from '../../src/core/merge.js';
import { emptySnapshot, cleanSnapshot } from '../../src/core/schema.js';
import { convertV1 } from '../../src/core/migrate-v1.js';
import { createBackup, readBackup, isEncryptedBackup } from '../../src/core/backup.js';
import { openDb } from '../../src/storage/db.js';
import { createRepository } from '../../src/storage/repository.js';
import { V1, V1_NOTES, memory } from '../helpers/fixtures.js';

const T = (n) => `2026-11-0${n}T10:00:00.000Z`;
const snap = (memories = [], tombstones = []) => ({ ...emptySnapshot(), memories, tombstones });
const grave = (id, deletedAt) => ({ id: `memories:${id}`, deletedAt });

describe('fusão', () => {
  it('junta registos diferentes e é igual nos dois sentidos', () => {
    const a = snap([memory('a')]);
    const b = snap([memory('b')]);
    expect(mergeSnapshots(a, b).memories).toHaveLength(2);
    expect(canonicalSnapshot(mergeSnapshots(a, b))).toBe(canonicalSnapshot(mergeSnapshots(b, a)));
  });
  it('fica com a edição mais recente', () => {
    const out = mergeSnapshots(
      snap([memory('a', { title: 'velho', updatedAt: T(1) })]),
      snap([memory('a', { title: 'novo', updatedAt: T(2) })]),
    );
    expect(out.memories[0].title).toBe('novo');
    expect(out.conflicts).toEqual([]);
  });
  it('guarda a versão preterida quando os dois lados editaram', () => {
    const local = snap([memory('a', { title: 'aqui', updatedAt: T(2) })]);
    const remote = snap([memory('a', { title: 'ali', updatedAt: T(3) })]);
    const out = mergeSnapshots(local, remote, new Map([['memories:a', T(1)]]));
    expect(out.memories[0].title).toBe('ali');
    expect(out.conflicts[0].record.title).toBe('aqui');
  });
  it('num empate com conteúdo diferente, conserva as duas versões', () => {
    const [a, b] = ['um', 'dois'].map((title) => snap([memory('a', { title })]));
    const [x, y] = [mergeSnapshots(a, b), mergeSnapshots(b, a)];
    expect(canonicalSnapshot(x)).toBe(canonicalSnapshot(y));
    expect([x.memories[0].title, x.conflicts[0].record.title].sort()).toEqual(['dois', 'um']);
  });
  it('propaga eliminações sem ressuscitar', () => {
    const out = mergeSnapshots(
      snap([], [grave('a', T(3))]),
      snap([memory('a', { updatedAt: T(1) })]),
    );
    expect(out.memories).toEqual([]);
    expect(out.tombstones).toHaveLength(1);
  });
  it('uma edição posterior à eliminação vence', () => {
    const out = mergeSnapshots(
      snap([], [grave('a', T(1))]),
      snap([memory('a', { updatedAt: T(3) })]),
    );
    expect(out.memories).toHaveLength(1);
    expect(out.tombstones).toEqual([]);
  });
  it('guarda a edição local quando o outro lado apagou depois', () => {
    const out = mergeSnapshots(
      snap([memory('a', { updatedAt: T(2) })]),
      snap([], [grave('a', T(3))]),
      new Map([['memories:a', T(1)]]),
    );
    expect(out.memories).toEqual([]);
    expect(out.conflicts).toHaveLength(1);
  });
});

describe('migração da v1', () => {
  it('preserva tudo e é idempotente', () => {
    const { snapshot, legacyWill, skipped } = convertV1(V1, V1_NOTES);
    expect(skipped).toEqual([]);
    expect(snapshot.memories[0]).toMatchObject(V1.memories[0]);
    expect(snapshot.memories[1]).toMatchObject(V1.memories[1]);
    expect(snapshot.people[0]).toMatchObject(V1.people[0]);
    expect(snapshot.bens[0]).toMatchObject({ ...V1.bens[0], value_est: '500' });
    expect(snapshot.collaborators[0].contributions[0].title).toBe('O quintal');
    expect(snapshot.audio[0]).toMatchObject({ blobId: 'a_1', duration: 12.5 });
    expect(snapshot.notes[0].text).toBe(V1_NOTES[0]);
    expect(snapshot.vida[0].blocks[0].status).toBe('verdadeiro');
    expect(legacyWill.content).toBe(V1.ethicalWill.content);
    expect(convertV1(V1, V1_NOTES)).toEqual(convertV1(V1, V1_NOTES));
  });
  it('não deixa o ethical will em claro nos dados', () => {
    expect(JSON.stringify(convertV1(V1).snapshot)).not.toContain('Sejam bons');
  });
  it('separa registos ilegíveis sem parar', () => {
    const { snapshot, skipped } = convertV1({ ...V1, memories: [...V1.memories, { stage: 'x' }] });
    expect(snapshot.memories).toHaveLength(2);
    expect(skipped).toHaveLength(1);
  });
});

describe('cópia de segurança', () => {
  const { snapshot } = convertV1(V1, V1_NOTES);
  const blobs = [{ id: 'a_1', type: 'audio/webm', bytes: new Uint8Array([1, 2, 3, 250]).buffer }];
  it('guarda e restaura tombstones (registos apagados)', async () => {
    const withTombstone = {
      ...snapshot,
      tombstones: [{ id: 'mem-1', deletedAt: '2026-01-02T03:04:05.000Z' }],
    };
    const back = await readBackup(await createBackup(withTombstone, []));
    expect(back.snapshot.tombstones).toEqual(withTombstone.tombstones);
  });
  it('ida e volta sem perdas', async () => {
    const back = await readBackup(await createBackup(snapshot, blobs));
    expect(canonicalSnapshot(back.snapshot)).toBe(canonicalSnapshot(snapshot));
    expect([...new Uint8Array(back.blobs[0].bytes)]).toEqual([1, 2, 3, 250]);
  });
  it('protegida por palavra-passe', async () => {
    const text = await createBackup(snapshot, blobs, 'chave');
    expect(isEncryptedBackup(text)).toBe(true);
    expect(text).not.toContain('bicicleta');
    await expect(readBackup(text, 'errada')).rejects.toThrow('Palavra-passe');
    expect((await readBackup(text, 'chave')).snapshot.memories).toHaveLength(2);
  });
  it('recusa ficheiros alterados ou estranhos', async () => {
    const text = await createBackup(snapshot, blobs);
    await expect(readBackup(text.replace('Lobito', 'Luanda'))).rejects.toThrow('corrompida');
    await expect(readBackup(text.replace('AQID', 'AQIE'))).rejects.toThrow('corrompida');
    await expect(readBackup(text.slice(0, -9))).rejects.toThrow('corrompido');
    await expect(readBackup('{"a":1}')).rejects.toThrow('não é uma cópia');
  });
  it('aceita o estado exportado da v1', async () => {
    expect((await readBackup(JSON.stringify(V1))).legacyWill.recipient).toBe('Luísa');
  });
  it('restaurar traz o que falta e não apaga o que existe', () => {
    const now = snap([memory('novo')], [grave('m_1', T(9))]);
    const out = restoreSnapshot(now, snapshot);
    expect(out.memories.map((m) => m.id).sort()).toEqual(['m_1', 'm_2', 'novo']);
    expect(out.tombstones).toEqual([]);
  });
});

describe('repositório', () => {
  let n = 0;
  const fresh = async () => {
    n += 1;
    const db = await openDb(`teste-${n}`);
    const repo = createRepository(db);
    await repo.createAccount({ id: 'p1', name: 'Ana' }, emptySnapshot());
    await repo.createAccount({ id: 'p2', name: 'Rui' }, emptySnapshot());
    await repo.open('p1');
    return { db, repo };
  };
  it('isola perfis e persiste', async () => {
    const { db, repo } = await fresh();
    await repo.commit({ put: [['memories', memory('a')]] });
    await repo.open('p2');
    expect(repo.all('memories')).toEqual([]);
    const again = createRepository(db);
    await again.open('p1');
    expect(again.get('memories', 'a').title).toBe('Título a');
  });
  it('apaga com marca, conta pendentes e guarda blobs', async () => {
    const { repo } = await fresh();
    const blob = new Blob([new Uint8Array([7, 8])], { type: 'image/jpeg' });
    await repo.commit({ put: [['memories', memory('a')]], putBlobs: [{ id: 'i1', blob }] });
    expect((await repo.blob('i1')).size).toBe(2);
    await repo.commit({ remove: [['memories', 'a']], removeBlobs: ['i1'] });
    expect(await repo.blob('i1')).toBe(null);
    expect(repo.snapshot().tombstones[0].id).toBe('memories:a');
    expect(repo.pendingCount()).toBe(1);
  });
  it('um registo inválido não grava nada do lote', async () => {
    const { repo } = await fresh();
    const bad = repo.commit({
      put: [
        ['memories', memory('a')],
        ['memories', { id: 'b' }],
      ],
    });
    await expect(bad).rejects.toThrow('inválido');
    expect(repo.all('memories')).toEqual([]);
  });
  it('uma fusão que falha deixa os dados como estavam', async () => {
    const { repo } = await fresh();
    await repo.commit({ put: [['memories', memory('a')]] });
    const failing = repo.mergeWith(() => {
      throw new Error('falhou');
    });
    await expect(failing).rejects.toThrow('falhou');
    expect(repo.all('memories')).toHaveLength(1);
  });
  it('valida o snapshot que produz', async () => {
    const { repo } = await fresh();
    await repo.commit({ put: [['memories', memory('a')]] });
    expect(cleanSnapshot({ schemaVersion: 2, ...repo.snapshot() }).memories).toHaveLength(1);
  });
});
