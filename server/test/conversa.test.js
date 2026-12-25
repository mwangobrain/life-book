import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, registerUser } from './helpers.js';
import { ProviderError, geminiChat } from '../src/vida/providers.js';
import { MAX_MENSAGENS } from '../src/conversa/index.js';

const fakeResponder = (over = {}) => {
  const calls = [];
  const fn = async ({ mensagens }) => {
    calls.push(mensagens);
    if (over.erro) throw over.erro;
    return over.resposta !== undefined ? over.resposta : 'Isso que contaste deve ter pesado.';
  };
  fn.calls = calls;
  return fn;
};

const mensagem = (texto = 'Hoje não consegui dormir.', papel = 'utilizador') => ({ papel, texto });

const pedir = (srv, token, mensagens) =>
  srv.request('POST', '/conversa', { token, body: { mensagens } });

test('Conversa: sem sessão não há conversa', async () => {
  const srv = await startTestServer({ conversaProviders: { responder: fakeResponder() } });
  try {
    const res = await srv.request('POST', '/conversa', { body: { mensagens: [mensagem()] } });
    assert.equal(res.status, 401);
    assert.equal(res.body.error.code, 'unauthorized');
  } finally {
    await srv.stop();
  }
});

test('Conversa: devolve a resposta do acompanhante com o histórico', async () => {
  const responder = fakeResponder();
  const srv = await startTestServer({ conversaProviders: { responder } });
  try {
    const user = await registerUser(srv);
    const res = await pedir(srv, user.accessToken, [
      mensagem('Perdi o meu pai há dois meses.'),
      mensagem('Lamento muito. Como têm sido os dias?', 'acompanhante'),
      mensagem('Difíceis à noite.'),
    ]);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.resposta, 'Isso que contaste deve ter pesado.');
    assert.equal(responder.calls.length, 1);
    assert.deepEqual(
      responder.calls[0].map((m) => m.papel),
      ['utilizador', 'acompanhante', 'utilizador'],
    );
    // Nada da conversa fica na base de dados do servidor: a única tabela é de contas.
    const tabelas = srv.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((r) => r.name);
    assert.ok(!tabelas.some((n) => /conversa|mensagem|chat/.test(n)), tabelas.join(','));
  } finally {
    await srv.stop();
  }
});

test('Conversa: o pedido é validado antes de chegar ao Gemini', async () => {
  const responder = fakeResponder();
  const srv = await startTestServer({ conversaProviders: { responder } });
  try {
    const user = await registerUser(srv);
    const vazio = await pedir(srv, user.accessToken, []);
    assert.equal(vazio.status, 422);

    const papelErrado = await pedir(srv, user.accessToken, [{ papel: 'admin', texto: 'Olá.' }]);
    assert.equal(papelErrado.status, 422);
    assert.ok(papelErrado.body.error.details.fields['mensagens[0].papel']);

    const semTexto = await pedir(srv, user.accessToken, [{ papel: 'utilizador', texto: '  ' }]);
    assert.equal(semTexto.status, 422);

    const longo = await pedir(srv, user.accessToken, [mensagem('a'.repeat(4001))]);
    assert.equal(longo.status, 422);

    const muitas = await pedir(
      srv,
      user.accessToken,
      Array.from({ length: MAX_MENSAGENS + 1 }, (_, i) =>
        mensagem(`Mensagem ${i}`, i % 2 ? 'acompanhante' : 'utilizador'),
      ),
    );
    assert.equal(muitas.status, 422);

    const ultimaDoRobo = await pedir(srv, user.accessToken, [
      mensagem('Olá.'),
      mensagem('Boa noite.', 'acompanhante'),
    ]);
    assert.equal(ultimaDoRobo.status, 422);

    assert.equal(responder.calls.length, 0, 'nada chegou ao fornecedor');
  } finally {
    await srv.stop();
  }
});

test('Conversa: sem chave 503, com falha 502, com demora 504 e resposta vazia 502', async () => {
  const casos = [
    { erro: new ProviderError('missing_key'), status: 503, code: 'conversa_unavailable' },
    { erro: new ProviderError('http'), status: 502, code: 'provider_error' },
    { erro: new ProviderError('timeout'), status: 504, code: 'provider_timeout' },
    { resposta: '   ', status: 502, code: 'provider_error' },
  ];
  for (const caso of casos) {
    const srv = await startTestServer({
      conversaProviders: { responder: fakeResponder(caso) },
    });
    try {
      const user = await registerUser(srv);
      const res = await pedir(srv, user.accessToken, [mensagem()]);
      assert.equal(res.status, caso.status, JSON.stringify(res.body));
      assert.equal(res.body.error.code, caso.code);
      if (caso.status === 503) {
        assert.deepEqual(res.body.error.details.missing, ['GEMINI_API_KEY']);
      }
    } finally {
      await srv.stop();
    }
  }
});

test('Conversa: 40 mensagens por hora por utilizador', async () => {
  const responder = fakeResponder();
  const srv = await startTestServer({
    conversaProviders: { responder },
    rateLimitDisabled: false,
  });
  try {
    const user = await registerUser(srv);
    for (let i = 0; i < 40; i += 1) {
      const res = await pedir(srv, user.accessToken, [mensagem(`Mensagem ${i}`)]);
      assert.equal(res.status, 200, `pedido ${i + 1}: ${JSON.stringify(res.body)}`);
    }
    const bloqueado = await pedir(srv, user.accessToken, [mensagem('Mais uma.')]);
    assert.equal(bloqueado.status, 429);
    assert.equal(bloqueado.body.error.code, 'rate_limited');
    assert.ok(Number(bloqueado.headers.get('retry-after')) > 0);
  } finally {
    await srv.stop();
  }
});

test('Conversa: o pedido ao Gemini leva cada mensagem e as instruções no sítio certo', async () => {
  const pedidos = [];
  const fetchFn = async (url, init) => {
    pedidos.push({ url, corpo: JSON.parse(init.body), cabecalhos: init.headers });
    return {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Estou aqui.' }] } }] }),
    };
  };
  const texto = await geminiChat({
    apiKey: 'chave-de-teste',
    model: 'gemini-de-teste',
    messages: [
      { role: 'utilizador', text: 'Uma frase.' },
      { role: 'acompanhante', text: 'Outra frase.' },
    ],
    system: 'Instruções do acompanhante.',
    fetchFn,
  });
  assert.equal(texto, 'Estou aqui.');
  assert.equal(pedidos.length, 1);
  assert.match(pedidos[0].url, /gemini-de-teste:generateContent$/);
  assert.equal(pedidos[0].cabecalhos['x-goog-api-key'], 'chave-de-teste');
  assert.equal(pedidos[0].corpo.systemInstruction.parts[0].text, 'Instruções do acompanhante.');
  assert.deepEqual(pedidos[0].corpo.contents, [
    { role: 'user', parts: [{ text: 'Uma frase.' }] },
    { role: 'model', parts: [{ text: 'Outra frase.' }] },
  ]);
});
