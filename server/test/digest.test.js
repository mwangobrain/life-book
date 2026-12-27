// Pergunta da semana (§23): liga-se, o email sai à segunda e a pergunta roda.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, registerUser } from './helpers.js';
import {
  PERGUNTAS,
  emailDaSemana,
  enviarPerguntasVencidas,
  perguntaDaVez,
  proximaSegunda,
} from '../src/digest/index.js';

const mailerFalso = () => {
  const enviados = [];
  const mailer = {
    ok: true,
    enviados,
    send: async (mensagem) => {
      enviados.push(mensagem);
      return { sent: mailer.ok !== false };
    },
  };
  return mailer;
};

test('Pergunta da semana: sem sessão não há nada', async () => {
  const srv = await startTestServer();
  try {
    assert.equal((await srv.request('GET', '/digest')).status, 401);
  } finally {
    await srv.stop();
  }
});

test('Pergunta da semana: começa desligada, com o email da conta', async () => {
  const srv = await startTestServer();
  try {
    const user = await registerUser(srv);
    const res = await srv.request('GET', '/digest', { token: user.accessToken });
    assert.equal(res.status, 200);
    assert.equal(res.body.digest.enabled, false);
    assert.equal(res.body.digest.email, user.user.email);
  } finally {
    await srv.stop();
  }
});

test('Pergunta da semana: liga, guarda o email novo e agenda a próxima segunda', async () => {
  const srv = await startTestServer();
  try {
    const user = await registerUser(srv);
    const res = await srv.request('PUT', '/digest', {
      token: user.accessToken,
      body: { enabled: true, email: 'outro@exemplo.ao' },
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.digest.enabled, true);
    assert.equal(res.body.digest.email, 'outro@exemplo.ao');
    const quando = new Date(res.body.digest.nextAt);
    assert.equal(quando.getUTCDay(), 1); // segunda-feira
    assert.equal(quando.getUTCHours(), 9);
    assert.ok(quando.getTime() > Date.now());
    // Desligar não perde o email escolhido.
    const off = await srv.request('PUT', '/digest', {
      token: user.accessToken,
      body: { enabled: false },
    });
    assert.equal(off.body.digest.enabled, false);
    assert.equal(off.body.digest.email, 'outro@exemplo.ao');
  } finally {
    await srv.stop();
  }
});

test('Pergunta da semana: email mal escrito é recusado', async () => {
  const srv = await startTestServer();
  try {
    const user = await registerUser(srv);
    const res = await srv.request('PUT', '/digest', {
      token: user.accessToken,
      body: { enabled: true, email: 'sem-arroba' },
    });
    assert.equal(res.status, 422);
  } finally {
    await srv.stop();
  }
});

test('Pergunta da semana: só sai a quem está ligado e já passou da hora', async () => {
  const srv = await startTestServer();
  const mailer = mailerFalso();
  try {
    const user = await registerUser(srv);
    // Sem linha nenhuma, ninguém recebe nada.
    assert.deepEqual(await enviarPerguntasVencidas({ db: srv.db, config: srv.config, mailer }), {
      enviadas: 0,
      porEnviar: 0,
    });

    const agora = new Date('2026-12-28T10:00:00.000Z'); // segunda-feira, 10h UTC
    const antes = new Date('2026-12-21T09:00:00.000Z');
    srv.db
      .prepare(
        `INSERT INTO digests (user_id, email, enabled, enviados, last_sent_at, next_at, created_at, updated_at)
         VALUES (?, 'ana@exemplo.ao', 1, 0, '', ?, ?, ?)`,
      )
      .run(user.user.id, antes.toISOString(), antes.toISOString(), antes.toISOString());

    const resultado = await enviarPerguntasVencidas({ db: srv.db, config: srv.config, mailer, now: agora });
    assert.deepEqual(resultado, { enviadas: 1, porEnviar: 0 });
    assert.equal(mailer.enviados.length, 1);
    assert.equal(mailer.enviados[0].to, 'ana@exemplo.ao');
    assert.match(mailer.enviados[0].text, new RegExp(PERGUNTAS[0].slice(0, 20).replace(/[?«»]/g, '.')));
    assert.match(mailer.enviados[0].text, /desligar/);

    const linha = srv.db.prepare('SELECT * FROM digests WHERE user_id = ?').get(user.user.id);
    assert.equal(linha.enviados, 1);
    assert.ok(new Date(linha.next_at).getTime() > agora.getTime());

    // Já não volta a sair na mesma semana.
    const outra = await enviarPerguntasVencidas({ db: srv.db, config: srv.config, mailer, now: agora });
    assert.equal(outra.enviadas, 0);
  } finally {
    await srv.stop();
  }
});

test('Pergunta da semana: sem SMTP tenta outra vez amanhã e não conta como enviada', async () => {
  const srv = await startTestServer();
  const mailer = mailerFalso();
  mailer.ok = false;
  try {
    const user = await registerUser(srv);
    const agora = new Date('2026-12-28T10:00:00.000Z');
    srv.db
      .prepare(
        `INSERT INTO digests (user_id, email, enabled, enviados, last_sent_at, next_at, created_at, updated_at)
         VALUES (?, 'ana@exemplo.ao', 1, 0, '', ?, ?, ?)`,
      )
      .run(user.user.id, agora.toISOString(), agora.toISOString(), agora.toISOString());
    const resultado = await enviarPerguntasVencidas({ db: srv.db, config: srv.config, mailer, now: agora });
    assert.deepEqual(resultado, { enviadas: 0, porEnviar: 1 });
    const linha = srv.db.prepare('SELECT * FROM digests WHERE user_id = ?').get(user.user.id);
    assert.equal(linha.enviados, 0);
    assert.ok(new Date(linha.next_at).getTime() > agora.getTime());
  } finally {
    await srv.stop();
  }
});

test('A pergunta da semana roda e volta ao princípio', () => {
  assert.equal(perguntaDaVez(0), PERGUNTAS[0]);
  assert.equal(perguntaDaVez(1), PERGUNTAS[1]);
  assert.equal(perguntaDaVez(PERGUNTAS.length), PERGUNTAS[0]);
  assert.equal(perguntaDaVez(-3), PERGUNTAS[0]);
  const email = emailDaSemana({ nome: 'Ana', pergunta: 'P?', link: 'https://a.ao', enviados: 2 });
  assert.match(email.text, /Olá, Ana\./);
  assert.match(email.text, /«P\?»/);
  assert.match(email.text, /pergunta 3/);
});

test('proximaSegunda: cai sempre na segunda-feira seguinte às 9h UTC', () => {
  const segunda = proximaSegunda(new Date('2026-12-27T11:00:00.000Z')); // domingo
  assert.equal(segunda.toISOString(), '2026-12-28T09:00:00.000Z');
  const naSegundaCedo = proximaSegunda(new Date('2026-12-28T08:00:00.000Z'));
  assert.equal(naSegundaCedo.toISOString(), '2026-12-28T09:00:00.000Z');
  const naSegundaTarde = proximaSegunda(new Date('2026-12-28T10:00:00.000Z'));
  assert.equal(naSegundaTarde.toISOString(), '2027-01-04T09:00:00.000Z');
});
