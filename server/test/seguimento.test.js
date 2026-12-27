// Perguntas de seguimento (§21): a IA lê o que foi contado e devolve perguntas curtas.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, registerUser } from './helpers.js';
import { registarUso } from '../src/comercial/quotas.js';
import { limparPerguntas, MAX_PERGUNTAS, MIN_TEXTO } from '../src/seguimento/index.js';

const fakeSugerir = (over = {}) => {
  const calls = [];
  const fn = async (pedido) => {
    calls.push(pedido);
    if (over.erro) throw over.erro;
    return over.resposta !== undefined
      ? over.resposta
      : { perguntas: ['Quem estava contigo quando isso aconteceu?', 'O que se ouvia?'] };
  };
  fn.calls = calls;
  return fn;
};

const texto = 'O meu pai trouxe a bicicleta de Benguela atada ao tejadilho do carro e eu caí logo no primeiro dia.';

const pedir = (srv, token, body) =>
  srv.request('POST', '/follow-ups', { token, body: body === undefined ? { texto } : body });

test('Perguntas de seguimento: sem sessão não há perguntas', async () => {
  const srv = await startTestServer({ seguimentoProviders: { sugerir: fakeSugerir() } });
  try {
    const res = await pedir(srv, null);
    assert.equal(res.status, 401);
  } finally {
    await srv.stop();
  }
});

test('Perguntas de seguimento: devolve as perguntas e leva o contexto', async () => {
  const sugerir = fakeSugerir();
  const srv = await startTestServer({ seguimentoProviders: { sugerir } });
  try {
    const user = await registerUser(srv);
    const res = await pedir(srv, user.accessToken, {
      texto,
      titulo: 'A bicicleta azul',
      etapa: 'Infância',
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.perguntas, [
      'Quem estava contigo quando isso aconteceu?',
      'O que se ouvia?',
    ]);
    assert.equal(sugerir.calls.length, 1);
    assert.match(sugerir.calls[0].prompt, /A bicicleta azul/);
    assert.match(sugerir.calls[0].prompt, /Infância/);
    assert.match(sugerir.calls[0].prompt, /Benguela/);
  } finally {
    await srv.stop();
  }
});

test('Perguntas de seguimento: texto curto é recusado com uma mensagem clara', async () => {
  const sugerir = fakeSugerir();
  const srv = await startTestServer({ seguimentoProviders: { sugerir } });
  try {
    const user = await registerUser(srv);
    const res = await pedir(srv, user.accessToken, { texto: 'Foi bom.' });
    assert.equal(res.status, 422);
    assert.match(res.body.error.details.fields.texto, new RegExp(String(MIN_TEXTO)));
    assert.equal(sugerir.calls.length, 0);
  } finally {
    await srv.stop();
  }
});

test('Perguntas de seguimento: sem chave do Gemini diz o que falta', async () => {
  const { ProviderError } = await import('../src/vida/providers.js');
  const srv = await startTestServer({
    seguimentoProviders: {
      sugerir: fakeSugerir({ erro: new ProviderError('missing_key', 0, 'Falta a chave.') }),
    },
  });
  try {
    const user = await registerUser(srv);
    const res = await pedir(srv, user.accessToken);
    assert.equal(res.status, 503);
    assert.equal(res.body.error.code, 'follow_up_unavailable');
  } finally {
    await srv.stop();
  }
});

test('Perguntas de seguimento: resposta vazia do fornecedor não passa', async () => {
  const srv = await startTestServer({
    seguimentoProviders: { sugerir: fakeSugerir({ resposta: { perguntas: ['   ', ''] } }) },
  });
  try {
    const user = await registerUser(srv);
    const res = await pedir(srv, user.accessToken);
    assert.equal(res.status, 502);
    assert.equal(res.body.error.code, 'provider_error');
  } finally {
    await srv.stop();
  }
});

test('Perguntas de seguimento: gasta a quota do plano e trava no limite', async () => {
  const sugerir = fakeSugerir();
  const srv = await startTestServer({ seguimentoProviders: { sugerir } });
  try {
    const user = await registerUser(srv);
    for (let i = 0; i < 3; i += 1) registarUso(srv.db, user.user.id, 'seguimentos');
    // Sem licença não há limite de pacote: as portas antigas continuam abertas.
    assert.equal((await pedir(srv, user.accessToken)).status, 200);
    const id = 'lic_seg';
    const agora = new Date().toISOString();
    srv.db
      .prepare(
        `INSERT INTO licenses (id, key_prefix, plan, status, max_devices, expires_at, created_at, updated_at, user_id, package_id, ciclo)
         VALUES (?, 'LV2.teste', 'annual', 'active', 1, ?, ?, ?, ?, 'pkg_essencial', 'anual')`,
      )
      .run(id, new Date(Date.now() + 365 * 86400000).toISOString(), agora, agora, user.user.id);
    srv.db.prepare('UPDATE users SET license_id = ? WHERE id = ?').run(id, user.user.id);
    // 3 registados antes + o pedido sem licença não contou: agora 3 de 40.
    assert.equal((await pedir(srv, user.accessToken)).status, 200);
    assert.equal(sugerir.calls.length, 2);
  } finally {
    await srv.stop();
  }
});

test('limparPerguntas: corta, tira repetidas e nunca passa de três', () => {
  const muitas = [
    'Quem estava contigo?',
    'quem estava contigo  ',
    `  ${'a'.repeat(400)}  `,
    'O que se ouvia?',
    'E depois?',
  ];
  const saida = limparPerguntas(muitas);
  assert.equal(saida.length, MAX_PERGUNTAS);
  assert.equal(saida[0], 'Quem estava contigo?');
  assert.ok(!saida.includes('quem estava contigo'));
  assert.ok(saida[1].length <= 180);
  assert.deepEqual(limparPerguntas(null), []);
});
