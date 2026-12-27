// Vídeo selado (§26.4): a cifra do ficheiro viaja com a carta e só abre na data.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { startTestServer, registerUser } from './helpers.js';
import { bindingOf } from '../src/seals/index.js';

const fakeMailer = () => {
  const enviados = [];
  return {
    enviados,
    configured: true,
    async send({ to, subject, text }) {
      enviados.push({ to, subject, text });
      return { sent: true };
    },
  };
};

/** O mesmo envelope do cliente: o teste não precisa de decifrar, só de ter forma válida. */
const envelopeFalso = (tamanho = 120) => ({
  v: 1,
  alg: 'PBKDF2-SHA256/AES-256-GCM',
  iterations: 310000,
  salt: Buffer.alloc(16, 7).toString('base64'),
  iv: Buffer.alloc(12, 9).toString('base64'),
  ct: crypto.randomBytes(tamanho).toString('base64'),
});

const cabeca = {
  kind: 'ethical-will',
  recipient: 'Ana',
  recipientEmail: 'ana@exemplo.ao',
  openDate: '2027-01-05',
  sealedAt: '2026-12-27T10:00:00.000Z',
  sealedBy: 'Zé',
};

/** O token vem no link devolvido pela rota. */
const tokenDe = (criado) => new URL(criado.body.link).searchParams.get('t');

const criar = (srv, user, extra = {}) =>
  srv.request('POST', '/seals', {
    token: user.accessToken,
    body: {
      ...cabeca,
      envelope: envelopeFalso(),
      password: 'palavra-secreta',
      ...extra,
    },
  });

test('Vídeo selado: grava a cifra e o email fala de um vídeo', async () => {
  const mailer = fakeMailer();
  const srv = await startTestServer({ mailer });
  try {
    const user = await registerUser(srv);
    const res = await criar(srv, user, {
      media: { mimeType: 'video/webm', envelope: envelopeFalso(5000) },
      titulo: 'A tarde no quintal',
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(mailer.enviados.length, 1);
    assert.match(mailer.enviados[0].subject, /vídeo/i);
    const linha = srv.db.prepare('SELECT * FROM seals WHERE id = ?').get(res.body.seal.id);
    assert.equal(linha.media_mime, 'video/webm');
    assert.equal(linha.titulo, 'A tarde no quintal');
    assert.ok(JSON.parse(linha.media_envelope).ct.length > 100);
  } finally {
    await srv.stop();
  }
});

test('Vídeo selado: a cifra só sai depois da data', async () => {
  const srv = await startTestServer();
  try {
    const user = await registerUser(srv);
    const criado = await criar(srv, user, {
      media: { mimeType: 'video/mp4', envelope: envelopeFalso(3000) },
      titulo: 'Uma história',
    });
    assert.equal(criado.status, 201, JSON.stringify(criado.body));
    const token = tokenDe(criado);

    // Antes da data: a carta pública diz que há vídeo, mas não o conteúdo.
    const antes = await srv.request('GET', `/public/seals/${token}`);
    assert.equal(antes.status, 200);
    assert.equal(antes.body.comVideo, true);
    assert.equal(antes.body.ready, false);
    assert.equal(antes.body.envelope, undefined);
    const midiaAntes = await srv.request('GET', `/public/seals/${token}/media`);
    assert.equal(midiaAntes.status, 403);

    // No dia: a cifra sai, com o mesmo aad da carta.
    srv.db.prepare('UPDATE seals SET open_date = ? WHERE token = ?').run('2026-12-01', token);
    const depois = await srv.request('GET', `/public/seals/${token}/media`);
    assert.equal(depois.status, 200);
    assert.equal(depois.body.mimeType, 'video/mp4');
    assert.equal(depois.body.titulo, 'Uma história');
    // O aad é o da carta tal como está guardada (a data foi mexida no teste).
    assert.equal(depois.body.aad, bindingOf({ ...cabeca, openDate: '2026-12-01' }));
    assert.ok(JSON.parse(JSON.stringify(depois.body.envelope)).ct);
  } finally {
    await srv.stop();
  }
});

test('Vídeo selado: acima do limite é recusado, e um envelope retirado fecha', async () => {
  const srv = await startTestServer();
  try {
    const user = await registerUser(srv);
    const grande = await criar(srv, user, {
      media: { mimeType: 'video/webm', envelope: { ...envelopeFalso(10), ct: 'a'.repeat(15000001) } },
    });
    assert.equal(grande.status, 422);
    assert.match(grande.body.error.details.fields.media, /10 MB/);

    const semEnvelope = await criar(srv, user, { media: { mimeType: 'video/webm' } });
    assert.equal(semEnvelope.status, 422);

    const tipo = await criar(srv, user, {
      media: { mimeType: 'application/zip', envelope: envelopeFalso() },
    });
    assert.equal(tipo.status, 422);

    const criado = await criar(srv, user, {
      media: { mimeType: 'video/webm', envelope: envelopeFalso() },
    });
    const token = tokenDe(criado);
    srv.db.prepare('UPDATE seals SET open_date = ? WHERE token = ?').run('2026-12-01', token);
    srv.db.prepare('UPDATE seals SET revoked_at = ? WHERE token = ?').run('2026-12-27', token);
    const retirado = await srv.request('GET', `/public/seals/${token}/media`);
    assert.equal(retirado.status, 410);
  } finally {
    await srv.stop();
  }
});

test('Carta sem vídeo continua sem rota de média', async () => {
  const srv = await startTestServer();
  try {
    const user = await registerUser(srv);
    const criado = await criar(srv, user);
    const token = tokenDe(criado);
    srv.db.prepare('UPDATE seals SET open_date = ? WHERE token = ?').run('2026-12-01', token);
    const midia = await srv.request('GET', `/public/seals/${token}/media`);
    assert.equal(midia.status, 404);
  } finally {
    await srv.stop();
  }
});
