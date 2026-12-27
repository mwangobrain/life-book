// Ethical Will por email (§19) — a carta selada no dispositivo e aberta por quem não tem o sistema.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { startTestServer, registerUser } from './helpers.js';
import { bindingOf } from '../src/seals/index.js';
import { entregarVencidas } from '../src/seals/delivery.js';

const DOMAIN = 'livro-vivo/envelope/v1|';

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

/** Sela como a aplicação sela (PBKDF2-SHA-256 + AES-256-GCM com o sal do domínio). */
function selar(texto, password, aad, iterations = 2000) {
  const salt = crypto.randomBytes(16);
  const key = crypto.pbkdf2Sync(
    Buffer.from(password.normalize('NFKC'), 'utf8'),
    Buffer.concat([Buffer.from(DOMAIN, 'utf8'), salt]),
    iterations,
    32,
    'sha256',
  );
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const ct = Buffer.concat([cipher.update(texto, 'utf8'), cipher.final(), cipher.getAuthTag()]);
  return {
    v: 1,
    alg: 'PBKDF2-SHA256/AES-256-GCM',
    iterations,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    ct: ct.toString('base64'),
  };
}

function abrir(envelope, password, aad) {
  const salt = Buffer.concat([
    Buffer.from(DOMAIN, 'utf8'),
    Buffer.from(envelope.salt, 'base64'),
  ]);
  const key = crypto.pbkdf2Sync(
    Buffer.from(password.normalize('NFKC'), 'utf8'),
    salt,
    envelope.iterations,
    32,
    'sha256',
  );
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'base64'));
  decipher.setAAD(Buffer.from(aad, 'utf8'));
  const bruto = Buffer.from(envelope.ct, 'base64');
  decipher.setAuthTag(bruto.subarray(-16));
  return Buffer.concat([decipher.update(bruto.subarray(0, -16)), decipher.final()]).toString('utf8');
}

const amanha = () => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};
const hoje = () => new Date().toISOString().slice(0, 10);

const CARTA = 'Filha, se leres isto é porque o dia chegou. Guarda o quintal.';

async function comCarta(srv, user, overrides = {}) {
  const kind = overrides.kind || 'ethical-will';
  const recipient = overrides.recipient || 'Ana';
  const openDate = overrides.openDate || hoje();
  const sealedAt = overrides.sealedAt || new Date().toISOString();
  const sealedBy = overrides.sealedBy || 'Miguel';
  const aad = bindingOf({ kind, recipient, openDate, sealedAt, sealedBy });
  const password = overrides.password || 'frase-de-quatro-palavras';
  const envelope = selar(CARTA, password, aad);
  const res = await srv.request('POST', '/seals', {
    token: user.accessToken,
    body: {
      kind,
      recipient,
      recipientEmail: overrides.recipientEmail || 'ana@exemplo.ao',
      openDate,
      sealedAt,
      sealedBy,
      envelope,
      password,
    },
  });
  return { res, envelope, aad, password };
}

test('Ethical Will: selar, email de boas-vindas com a palavra-passe e lista do autor', async () => {
  const mailer = fakeMailer();
  const srv = await startTestServer({ mailer });
  try {
    const user = await registerUser(srv);
    const { res } = await comCarta(srv, user, { openDate: amanha() });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.entrega, 'enviado');
    assert.match(res.body.link, /\/envelope\.html\?t=/);
    assert.equal(res.body.seal.welcome, 'enviado');

    // O primeiro email explica o que vai acontecer, entrega a palavra-passe e a data.
    assert.equal(mailer.enviados.length, 1);
    const primeiro = mailer.enviados[0];
    assert.equal(primeiro.to, 'ana@exemplo.ao');
    assert.match(primeiro.subject, /Miguel deixou-te uma carta/);
    assert.match(primeiro.text, /frase-de-quatro-palavras/);
    assert.match(primeiro.text, /abre a .* de .* de \d{4}\./);
    assert.match(primeiro.text, /recebes outra mensagem, com o link/);

    // O envelope não volta para o autor e a palavra-passe não fica guardada.
    const lista = await srv.request('GET', '/seals', { token: user.accessToken });
    assert.equal(lista.status, 200);
    assert.equal(lista.body.seals.length, 1);
    assert.equal(lista.body.seals[0].envelope, undefined);
    const guardada = srv.db.prepare('SELECT * FROM seals').get();
    assert.equal(guardada.envelope.includes('quintal'), false);
    assert.equal(JSON.stringify(guardada).includes('frase-de-quatro-palavras'), false);
  } finally {
    await srv.stop();
  }
});

test('Ethical Will: antes da data o link não mostra a carta; na data mostra', async () => {
  const mailer = fakeMailer();
  const srv = await startTestServer({ mailer });
  try {
    const user = await registerUser(srv);

    // Carta para amanhã: a página pública diz quando abre e não entrega o envelope.
    const futura = await comCarta(srv, user, { openDate: amanha() });
    const tokenFuturo = futura.res.body.link.split('t=')[1];
    const antes = await srv.request('GET', `/public/seals/${tokenFuturo}`);
    assert.equal(antes.status, 200);
    assert.equal(antes.body.ready, false);
    assert.equal(antes.body.envelope, undefined);
    assert.equal(antes.body.openDate, amanha());
    assert.equal(antes.body.recipient, 'Ana');

    // Carta que abre hoje: a mesma página entrega o envelope e o texto de integridade.
    const hojeMesmo = await comCarta(srv, user, { openDate: hoje(), recipient: 'Rui' });
    const tokenHoje = hojeMesmo.res.body.link.split('t=')[1];
    const depois = await srv.request('GET', `/public/seals/${tokenHoje}`);
    assert.equal(depois.body.ready, true);
    assert.ok(depois.body.envelope && depois.body.aad);
    assert.equal(abrir(depois.body.envelope, 'frase-de-quatro-palavras', depois.body.aad), CARTA);

    const aberta = await srv.request('POST', `/public/seals/${tokenHoje}/opened`);
    assert.equal(aberta.status, 204);
    const autor = await srv.request('GET', '/seals', { token: user.accessToken });
    assert.ok(autor.body.seals.find((s) => s.recipient === 'Rui').openedAt);
  } finally {
    await srv.stop();
  }
});

test('Ethical Will: na data sai o segundo email com o link', async () => {
  const mailer = fakeMailer();
  const srv = await startTestServer({ mailer });
  try {
    const user = await registerUser(srv);
    const { res } = await comCarta(srv, user, { openDate: hoje() });
    const token = res.body.link.split('t=')[1];
    assert.equal(mailer.enviados.length, 1);

    const entrega = await entregarVencidas({ db: srv.db, config: srv.config, mailer });
    assert.equal(entrega.enviadas, 1);
    assert.equal(mailer.enviados.length, 2);
    assert.match(mailer.enviados[1].subject, /A carta de Miguel já pode ser aberta/);
    assert.match(mailer.enviados[1].text, new RegExp(`envelope\\.html\\?t=${token}`));

    // Não se repete: a segunda passagem não manda nada.
    const outra = await entregarVencidas({ db: srv.db, config: srv.config, mailer });
    assert.equal(outra.enviadas, 0);
    assert.equal(mailer.enviados.length, 2);
  } finally {
    await srv.stop();
  }
});

test('Ethical Will: reenviar o primeiro email exige a palavra-passe certa', async () => {
  const mailer = fakeMailer();
  const srv = await startTestServer({ mailer });
  try {
    const user = await registerUser(srv);
    const { res } = await comCarta(srv, user, { openDate: amanha() });
    const id = res.body.seal.id;

    const errada = await srv.request('POST', `/seals/${id}/welcome`, {
      token: user.accessToken,
      body: { password: 'outra-coisa-qualquer' },
    });
    assert.equal(errada.status, 422);
    assert.equal(mailer.enviados.length, 1);

    const certa = await srv.request('POST', `/seals/${id}/welcome`, {
      token: user.accessToken,
      body: { password: 'frase-de-quatro-palavras' },
    });
    assert.equal(certa.status, 200, JSON.stringify(certa.body));
    assert.equal(mailer.enviados.length, 2);
    assert.equal(certa.body.seal.welcome, 'enviado');
  } finally {
    await srv.stop();
  }
});

test('Ethical Will: carta retirada deixa de abrir', async () => {
  const mailer = fakeMailer();
  const srv = await startTestServer({ mailer });
  try {
    const user = await registerUser(srv);
    const { res } = await comCarta(srv, user, { openDate: hoje() });
    const token = res.body.link.split('t=')[1];

    const antes = await srv.request('GET', `/public/seals/${token}`);
    assert.equal(antes.status, 200);

    const retirada = await srv.request('DELETE', `/seals/${res.body.seal.id}`, {
      token: user.accessToken,
    });
    assert.equal(retirada.status, 204);

    const depois = await srv.request('GET', `/public/seals/${token}`);
    assert.equal(depois.status, 410);

    // E o envelope desapareceu da base.
    const guardada = srv.db.prepare('SELECT envelope, revoked_at FROM seals').get();
    assert.equal(guardada.envelope, '{}');
    assert.ok(guardada.revoked_at);
  } finally {
    await srv.stop();
  }
});

test('Ethical Will: validação do pedido', async () => {
  const mailer = fakeMailer();
  const srv = await startTestServer({ mailer });
  try {
    const user = await registerUser(srv);
    const semEmail = await srv.request('POST', '/seals', {
      token: user.accessToken,
      body: { recipient: 'Ana', recipientEmail: 'nao-é-email', openDate: '2020-01-01' },
    });
    assert.equal(semEmail.status, 422);
    assert.equal(mailer.enviados.length, 0);

    // Sem sessão não se cria carta.
    const anonimo = await srv.request('POST', '/seals', { body: {} });
    assert.equal(anonimo.status, 401);

    const tokenInvalido = await srv.request('GET', '/public/seals/curto');
    assert.equal(tokenInvalido.status, 404);
  } finally {
    await srv.stop();
  }
});
