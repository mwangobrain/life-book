import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, registerUser } from './helpers.js';

const IMAGEM = Buffer.from('fotografia falsa').toString('base64');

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

async function comLink(srv, user, mailer) {
  const res = await srv.request('POST', '/collab/links', {
    token: user.accessToken,
    body: { ownerName: 'Miguel', stage: 'infantil', question: 'Qual é a primeira coisa de que te lembras?' },
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.link;
}

const submeter = (srv, token, body = {}) =>
  srv.request('POST', `/collab/links/${token}/submissions`, {
    body: {
      authorName: 'Tia Amélia',
      authorEmail: 'amelia@exemplo.ao',
      title: 'A tarde do poço',
      narrative: 'Estávamos os três no quintal quando a água subiu.',
      ...body,
    },
  });

test('Colaboração: criar link, página pública e memória enviada', async () => {
  const mailer = fakeMailer();
  const srv = await startTestServer({ mailer });
  try {
    const user = await registerUser(srv);
    const link = await comLink(srv, user, mailer);
    assert.match(link.url, /\/colab\.html\?t=/);
    assert.match(link.token, /^[a-f0-9]{48}$/);

    const publico = await srv.request('GET', `/collab/links/${link.token}`);
    assert.equal(publico.status, 200);
    assert.equal(publico.body.ownerName, 'Miguel');
    assert.equal(publico.body.question, 'Qual é a primeira coisa de que te lembras?');

    // Quem colabora não tem sessão nenhuma.
    const envio = await submeter(srv, link.token, { transcribed: true });
    assert.equal(envio.status, 201, JSON.stringify(envio.body));

    const lista = await srv.request('GET', '/collab/submissions?status=pending', {
      token: user.accessToken,
    });
    assert.equal(lista.status, 200);
    assert.equal(lista.body.submissions.length, 1);
    assert.equal(lista.body.submissions[0].authorName, 'Tia Amélia');
    assert.equal(lista.body.submissions[0].transcribed, true);
    assert.equal(lista.body.submissions[0].hasImage, false);
  } finally {
    await srv.stop();
  }
});

test('Colaboração: o link valida tudo e não deixa passar o que falta', async () => {
  const srv = await startTestServer({ mailer: fakeMailer() });
  try {
    const user = await registerUser(srv);
    const link = await comLink(srv, user, srv.mailer);

    const semEmail = await submeter(srv, link.token, { authorEmail: 'nao-e-email' });
    assert.equal(semEmail.status, 422);

    const semTexto = await submeter(srv, link.token, { narrative: '   ' });
    assert.equal(semTexto.status, 422);

    const tokenErrado = await srv.request('GET', '/collab/links/00000000');
    assert.equal(tokenErrado.status, 404);

    const desconhecido = await srv.request('GET', `/collab/links/${'a'.repeat(48)}`);
    assert.equal(desconhecido.status, 404);

    // Link revogado deixa de abrir.
    const revogado = await srv.request('DELETE', `/collab/links/${link.id}`, {
      token: user.accessToken,
    });
    assert.equal(revogado.status, 200);
    const fechado = await srv.request('GET', `/collab/links/${link.token}`);
    assert.equal(fechado.status, 404);
  } finally {
    await srv.stop();
  }
});

test('Colaboração: imagem guardada, lida pelo autor e apagada ao decidir', async () => {
  const srv = await startTestServer({ mailer: fakeMailer() });
  try {
    const user = await registerUser(srv);
    const link = await comLink(srv, user, srv.mailer);
    const envio = await submeter(srv, link.token, { image: IMAGEM, imageType: 'image/png', imageName: 'quintal.png' });
    assert.equal(envio.status, 201, JSON.stringify(envio.body));
    const id = envio.body.id;

    const media = await srv.request('GET', `/collab/submissions/${id}/media`, {
      token: user.accessToken,
    });
    assert.equal(media.status, 200);
    assert.equal(media.body.base64, IMAGEM);
    assert.equal(media.body.mimeType, 'image/png');

    const decisao = await srv.request('POST', `/collab/submissions/${id}/review`, {
      token: user.accessToken,
      body: { decision: 'approve' },
    });
    assert.equal(decisao.status, 200);
    assert.equal(decisao.body.status, 'approved');
    assert.equal(decisao.body.thanked, true);

    const depois = await srv.request('GET', `/collab/submissions/${id}/media`, {
      token: user.accessToken,
    });
    assert.equal(depois.status, 404, 'a imagem sai do servidor depois da decisão');

    const outra = await srv.request('POST', `/collab/submissions/${id}/review`, {
      token: user.accessToken,
      body: { decision: 'reject' },
    });
    assert.equal(outra.status, 409);
  } finally {
    await srv.stop();
  }
});

test('Colaboração: o agradecimento vai para o email de quem escreveu', async () => {
  const mailer = fakeMailer();
  const srv = await startTestServer({ mailer });
  try {
    const user = await registerUser(srv);
    const link = await comLink(srv, user, mailer);
    const envio = await submeter(srv, link.token);
    await srv.request('POST', `/collab/submissions/${envio.body.id}/review`, {
      token: user.accessToken,
      body: { decision: 'approve' },
    });
    assert.equal(mailer.enviados.length, 1);
    assert.equal(mailer.enviados[0].to, 'amelia@exemplo.ao');
    assert.match(mailer.enviados[0].subject, /Miguel/);
    assert.match(mailer.enviados[0].text, /A tarde do poço/);
  } finally {
    await srv.stop();
  }
});

test('Colaboração: quem escreve convida outra pessoa com uma mensagem', async () => {
  const mailer = fakeMailer();
  const srv = await startTestServer({ mailer });
  try {
    const user = await registerUser(srv);
    const link = await comLink(srv, user, mailer);
    const resposta = await srv.request('POST', `/collab/links/${link.token}/invites`, {
      body: {
        inviterName: 'Tia Amélia',
        emails: ['primo@exemplo.ao', 'prima@exemplo.ao'],
        message: 'Lembras-te do verão no Lubango? Conta isso ao Miguel.',
      },
    });
    assert.equal(resposta.status, 200, JSON.stringify(resposta.body));
    assert.equal(resposta.body.sent, 2);
    assert.equal(mailer.enviados.length, 2);
    assert.match(mailer.enviados[0].text, /Lubango/);
    assert.match(mailer.enviados[0].text, /colab\.html\?t=/);
  } finally {
    await srv.stop();
  }
});

test('Colaboração: um envio que rebenta não derruba o convite nem a aprovação', async () => {
  const mailer = {
    configured: true,
    async send() {
      throw new Error('SMTP sem palavra-passe');
    },
  };
  const srv = await startTestServer({ mailer });
  try {
    const user = await registerUser(srv);
    const link = await comLink(srv, user, mailer);
    const convite = await srv.request('POST', `/collab/links/${link.token}/invites`, {
      body: { inviterName: 'Tia Amélia', emails: ['primo@exemplo.ao'], message: 'Olá' },
    });
    assert.equal(convite.status, 200, JSON.stringify(convite.body));
    assert.equal(convite.body.pending, 1);

    const envio = await submeter(srv, link.token);
    const decisao = await srv.request('POST', `/collab/submissions/${envio.body.id}/review`, {
      token: user.accessToken,
      body: { decision: 'approve' },
    });
    assert.equal(decisao.status, 200);
    assert.equal(decisao.body.thanked, false);
  } finally {
    await srv.stop();
  }
});

test('Colaboração: sem SMTP o envio fica por enviar, mas a memória entra', async () => {
  const mailer = { configured: false, sent: [], async send() { return { sent: false, reason: 'smtp_nao_configurado' }; } };
  const srv = await startTestServer({ mailer });
  try {
    const user = await registerUser(srv);
    const link = await comLink(srv, user, mailer);
    const envio = await submeter(srv, link.token);
    const decisao = await srv.request('POST', `/collab/submissions/${envio.body.id}/review`, {
      token: user.accessToken,
      body: { decision: 'approve' },
    });
    assert.equal(decisao.status, 200);
    assert.equal(decisao.body.status, 'approved');
    assert.equal(decisao.body.thanked, false);
  } finally {
    await srv.stop();
  }
});
