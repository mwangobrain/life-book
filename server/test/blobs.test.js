// Ficheiros cifrados dos utilizadores (§28): o servidor guarda bytes que não sabe ler.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, registerUser } from './helpers.js';
import fs from 'node:fs';

const enviar = (srv, token, id, bytes) => srv.request('PUT', `/blobs/${id}`, { token, body: bytes });

test('Ficheiros: sem sessão não há nada', async () => {
  const srv = await startTestServer();
  try {
    assert.equal((await srv.request('GET', '/blobs')).status, 401);
    assert.equal((await enviar(srv, null, 'abc12345', Buffer.from('x'))).status, 401);
  } finally {
    await srv.stop();
  }
});

test('Ficheiros: guarda, lê e apaga', async () => {
  const srv = await startTestServer();
  try {
    const user = await registerUser(srv);
    const bytes = Buffer.from('conteúdo cifrado de uma fotografia');
    const enviado = await enviar(srv, user.accessToken, 'img_1', bytes);
    assert.equal(enviado.status, 200, JSON.stringify(enviado.body));
    assert.equal(enviado.body.blob.bytes, bytes.length);
    assert.match(enviado.body.blob.sha256, /^[0-9a-f]{64}$/);

    const lista = await srv.request('GET', '/blobs', { token: user.accessToken });
    assert.equal(lista.status, 200);
    assert.equal(lista.body.ficheiros, 1);
    assert.equal(lista.body.blobs[0].id, 'img_1');

    const baixado = await srv.request('GET', '/blobs/img_1', { token: user.accessToken, bytes: true });
    assert.equal(baixado.status, 200);
    assert.equal(baixado.bytes.toString(), bytes.toString());

    const apagado = await srv.request('DELETE', '/blobs/img_1', { token: user.accessToken });
    assert.equal(apagado.status, 204);
    assert.equal((await srv.request('GET', '/blobs/img_1', { token: user.accessToken })).status, 404);
    assert.equal((await srv.request('DELETE', '/blobs/img_1', { token: user.accessToken })).status, 404);
  } finally {
    await srv.stop();
  }
});

test('Ficheiros: cada conta só vê os seus', async () => {
  const srv = await startTestServer();
  try {
    const ana = await registerUser(srv);
    const zé = await registerUser(srv, 'ze@exemplo.ao');
    await enviar(srv, ana.accessToken, 'foto_ana', Buffer.from('só da Ana'));
    const lista = await srv.request('GET', '/blobs', { token: zé.accessToken });
    assert.equal(lista.body.ficheiros, 0);
    assert.equal((await srv.request('GET', '/blobs/foto_ana', { token: zé.accessToken })).status, 404);
  } finally {
    await srv.stop();
  }
});

test('Ficheiros: substituir não conta duas vezes e o limite do pacote trava', async () => {
  const srv = await startTestServer();
  try {
    const user = await registerUser(srv);
    // 1 MB de quota: um ficheiro de 700 KB cabe, uma substituição de 700 KB também,
    // mas um segundo ficheiro de 700 KB já não.
    srv.db.prepare('UPDATE users SET quota_bytes = ? WHERE id = ?').run(1024 * 1024, user.user.id);
    const grande = Buffer.alloc(700 * 1024, 7);
    assert.equal((await enviar(srv, user.accessToken, 'video_1', grande)).status, 200);
    assert.equal((await enviar(srv, user.accessToken, 'video_1', grande)).status, 200);
    const segundo = await enviar(srv, user.accessToken, 'video_2', grande);
    assert.equal(segundo.status, 413);
    assert.equal(segundo.body.error.code, 'quota_exceeded');
  } finally {
    await srv.stop();
  }
});

test('Ficheiros: identificador estranho e vazio são recusados', async () => {
  const srv = await startTestServer();
  try {
    const user = await registerUser(srv);
    const estranho = await enviar(srv, user.accessToken, '..%2Fetc%2Fpasswd', Buffer.from('x'));
    assert.ok([404, 422].includes(estranho.status), String(estranho.status));
    const vazio = await enviar(srv, user.accessToken, 'vazio_1', Buffer.alloc(0));
    assert.equal(vazio.status, 422);
  } finally {
    await srv.stop();
  }
});

test('Ficheiros: acima do tamanho máximo por ficheiro é recusado', async () => {
  const srv = await startTestServer({ blobMaxBytes: 1024 });
  try {
    const user = await registerUser(srv);
    const res = await enviar(srv, user.accessToken, 'grande_1', Buffer.alloc(2048, 1));
    assert.equal(res.status, 413);
  } finally {
    await srv.stop();
  }
});

test('Ficheiros: o ficheiro fica no disco do servidor', async () => {
  const srv = await startTestServer();
  try {
    const user = await registerUser(srv);
    await enviar(srv, user.accessToken, 'audio_1', Buffer.from('som'));
    const caminho = `${srv.config.blobsDir}/${user.user.id}/audio_1`;
    assert.equal(fs.readFileSync(caminho, 'utf8'), 'som');
  } finally {
    await srv.stop();
  }
});
