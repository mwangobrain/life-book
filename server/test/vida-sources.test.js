import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, registerUser } from './helpers.js';
import { ProviderError } from '../src/vida/providers.js';

const TEXTO = `${'A Ana publicou o primeiro artigo sobre a cidade em 2019. '.repeat(6)}Foi um ano de mudança.`;

/** Extração falsa: devolve a página pedida sem tocar na internet. */
const fakeExtract = (overrides = {}) => async (url) => {
  if (overrides.fail) {
    throw new ProviderError('extract', 0, 'A página pede início de sessão.');
  }
  return {
    url,
    titulo: overrides.titulo || 'Perfil profissional de Ana Silva',
    texto: overrides.texto || TEXTO,
  };
};

const fakeReadDocument = () => async ({ buffer }) => buffer.toString('utf8');

/** Gemini falso: devolve sempre a mesma proposta, a partir do prompt recebido. */
const fakeGemini = (overrides = {}) => {
  const calls = [];
  const fn = async (prompt) => {
    calls.push(prompt);
    return {
      titulo: overrides.titulo || 'O primeiro artigo publicado',
      narrativa:
        overrides.narrativa ||
        'Publiquei o meu primeiro artigo sobre a cidade em 2019. Foi um ano de mudança. Escrevi sobre as ruas que conhecia. Guardei o recorte do jornal.',
      factos: overrides.factos || {
        datas: ['2019-05-01'],
        pessoas: ['Ana Silva'],
        lugares: ['Luanda'],
        temas: ['arquitectura'],
      },
      etapa: overrides.etapa || 'adulto',
    };
  };
  fn.calls = calls;
  return fn;
};

const providers = (overrides = {}) => ({
  extract: fakeExtract(overrides.extract),
  readDocument: fakeReadDocument(),
  gemini: fakeGemini(overrides.gemini),
});

test('Fontes: link público vira proposta e só entra na história depois de aprovado', async () => {
  const srv = await startTestServer({ vidaProviders: providers() });
  try {
    const user = await registerUser(srv);
    const created = await srv.request('POST', '/vida/sources', {
      token: user.accessToken,
      body: { tipo: 'artigo', url: 'https://revista.exemplo.ao/ana-silva-2019' },
    });
    assert.equal(created.status, 201);
    const source = created.body.source;
    assert.equal(source.tipo, 'artigo');
    assert.equal(source.estado, 'proposta');
    assert.equal(source.titulo, 'O primeiro artigo publicado');
    assert.equal(source.etapa, 'adulto');
    assert.deepEqual(source.factos.pessoas, ['Ana Silva']);
    assert.ok(source.narrativa.length >= 40);
    assert.equal(source.texto, undefined, 'o texto completo não vai na criação');
    assert.ok(source.preview.length > 0);

    // A lista mostra a proposta; o detalhe traz o texto guardado.
    const list = await srv.request('GET', '/vida/sources', { token: user.accessToken });
    assert.equal(list.status, 200);
    assert.equal(list.body.sources.length, 1);
    assert.equal(list.body.sources[0].estado, 'proposta');
    const one = await srv.request('GET', `/vida/sources/${source.id}`, { token: user.accessToken });
    assert.equal(one.status, 200);
    assert.ok(one.body.source.texto.includes('primeiro artigo'));

    // O utilizador corrige a proposta: a versão dele é a que fica.
    const edited = await srv.request('PATCH', `/vida/sources/${source.id}`, {
      token: user.accessToken,
      body: {
        titulo: 'O recorte do jornal',
        narrativa: 'Corrigi esta memória à mão. Publiquei o primeiro artigo em 2019 e guardei o recorte.',
        etapa: 'juventude',
        factos: { datas: ['2019-05-01'], pessoas: ['Ana Silva', 'Tio Zé'], lugares: ['Luanda'], temas: [] },
      },
    });
    assert.equal(edited.status, 200);
    assert.equal(edited.body.source.estado, 'proposta');
    assert.equal(edited.body.source.titulo, 'O recorte do jornal');
    assert.deepEqual(edited.body.source.factos.pessoas, ['Ana Silva', 'Tio Zé']);

    const approved = await srv.request('POST', `/vida/sources/${source.id}/approve`, {
      token: user.accessToken,
      body: {},
    });
    assert.equal(approved.status, 200);
    assert.equal(approved.body.source.estado, 'aprovada');
    assert.ok(approved.body.source.aprovadaEm);

    const memoria = approved.body.memoria;
    assert.equal(memoria.id, `m_${source.id}`);
    assert.equal(memoria.stage, 'juventude');
    assert.equal(memoria.title, 'O recorte do jornal');
    assert.match(memoria.narrative, /Corrigi esta memória à mão/);
    assert.equal(memoria.people, 'Ana Silva, Tio Zé');
    assert.equal(memoria.place, 'Luanda');
    assert.equal(memoria.source, 'https://revista.exemplo.ao/ana-silva-2019');
    assert.ok(memoria.date.startsWith('2019-05-01'));

    // Aprovada fica fechada: nem se edita, nem se aprova outra vez.
    const again = await srv.request('PATCH', `/vida/sources/${source.id}`, {
      token: user.accessToken,
      body: { titulo: 'Outro' },
    });
    assert.equal(again.status, 409);
    assert.equal(again.body.error.code, 'source_locked');
    const second = await srv.request('POST', `/vida/sources/${source.id}/approve`, {
      token: user.accessToken,
      body: {},
    });
    assert.equal(second.status, 409);
  } finally {
    await srv.stop();
  }
});

test('Fontes: rejeitar arquiva a fonte e não cria memória', async () => {
  const srv = await startTestServer({ vidaProviders: providers() });
  try {
    const user = await registerUser(srv);
    const created = await srv.request('POST', '/vida/sources', {
      token: user.accessToken,
      body: { tipo: 'texto', nome: 'Notas antigas', texto: TEXTO },
    });
    assert.equal(created.status, 201);
    const { source } = created.body;

    const rejected = await srv.request('POST', `/vida/sources/${source.id}/reject`, {
      token: user.accessToken,
      body: {},
    });
    assert.equal(rejected.status, 200);
    assert.equal(rejected.body.source.estado, 'rejeitada');
    assert.equal(rejected.body.memoria, undefined);

    const approve = await srv.request('POST', `/vida/sources/${source.id}/approve`, {
      token: user.accessToken,
      body: {},
    });
    assert.equal(approve.status, 409);

    const list = await srv.request('GET', '/vida/sources', { token: user.accessToken });
    assert.equal(list.body.sources[0].estado, 'rejeitada');
  } finally {
    await srv.stop();
  }
});

test('Fontes: página atrás de login é recusada com a alternativa de colar o texto', async () => {
  const srv = await startTestServer({ vidaProviders: providers({ extract: { fail: true } }) });
  try {
    const user = await registerUser(srv);
    const res = await srv.request('POST', '/vida/sources', {
      token: user.accessToken,
      body: { tipo: 'perfil', url: 'https://www.facebook.com/anasilva' },
    });
    assert.equal(res.status, 422);
    assert.equal(res.body.error.code, 'source_extraction_failed');
    assert.match(res.body.error.message, /cola-o à mão/);
    const list = await srv.request('GET', '/vida/sources', { token: user.accessToken });
    assert.deepEqual(list.body.sources, []);
  } finally {
    await srv.stop();
  }
});

test('Fontes: só http(s), texto curto recusado e documento lido', async () => {
  const srv = await startTestServer({ vidaProviders: providers() });
  try {
    const user = await registerUser(srv);
    const dangerous = await srv.request('POST', '/vida/sources', {
      token: user.accessToken,
      body: { tipo: 'artigo', url: 'javascript:alert(1)' },
    });
    assert.equal(dangerous.status, 422);

    const short = await srv.request('POST', '/vida/sources', {
      token: user.accessToken,
      body: { tipo: 'texto', texto: 'curto' },
    });
    assert.equal(short.status, 422);

    const doc = await srv.request('POST', '/vida/sources', {
      token: user.accessToken,
      body: {
        tipo: 'documento',
        nome: 'memorias.txt',
        mime: 'text/plain',
        conteudo: Buffer.from(TEXTO, 'utf8').toString('base64'),
      },
    });
    assert.equal(doc.status, 201);
    assert.equal(doc.body.source.tipo, 'documento');
    assert.equal(doc.body.source.titulo, 'O primeiro artigo publicado');
    assert.equal(doc.body.source.nome, 'memorias.txt');

    // Apagar a fonte apaga o texto guardado.
    const removed = await srv.request('DELETE', `/vida/sources/${doc.body.source.id}`, {
      token: user.accessToken,
    });
    assert.equal(removed.status, 204);
    const gone = await srv.request('GET', `/vida/sources/${doc.body.source.id}`, {
      token: user.accessToken,
    });
    assert.equal(gone.status, 404);
  } finally {
    await srv.stop();
  }
});

test('Fontes: documento acima do limite é recusado sem gravar', async () => {
  const srv = await startTestServer({
    vidaProviders: providers(),
    vidaMaxDocumentBytes: 64,
  });
  try {
    const user = await registerUser(srv);
    const res = await srv.request('POST', '/vida/sources', {
      token: user.accessToken,
      body: {
        tipo: 'documento',
        nome: 'grande.txt',
        mime: 'text/plain',
        conteudo: Buffer.alloc(200, 97).toString('base64'),
      },
    });
    assert.equal(res.status, 413);
    assert.equal(res.body.error.code, 'payload_too_large');
    const list = await srv.request('GET', '/vida/sources', { token: user.accessToken });
    assert.deepEqual(list.body.sources, []);
  } finally {
    await srv.stop();
  }
});

test('Fontes: sem as chaves responde 503 e diz quais faltam', async () => {
  const srv = await startTestServer({ tavilyApiKey: '', geminiApiKey: '' });
  try {
    const user = await registerUser(srv);
    const link = await srv.request('POST', '/vida/sources', {
      token: user.accessToken,
      body: { tipo: 'artigo', url: 'https://exemplo.ao/ana' },
    });
    assert.equal(link.status, 503);
    assert.deepEqual(link.body.error.details.missing, ['TAVILY_API_KEY', 'GEMINI_API_KEY']);

    const text = await srv.request('POST', '/vida/sources', {
      token: user.accessToken,
      body: { tipo: 'texto', texto: TEXTO },
    });
    assert.equal(text.status, 503);
    assert.deepEqual(text.body.error.details.missing, ['GEMINI_API_KEY']);
  } finally {
    await srv.stop();
  }
});

test('Fontes: cada utilizador só vê as suas', async () => {
  const srv = await startTestServer({ vidaProviders: providers() });
  try {
    const ana = await registerUser(srv, 'ana@exemplo.ao');
    const bruno = await registerUser(srv, 'bruno@exemplo.ao');
    const created = await srv.request('POST', '/vida/sources', {
      token: ana.accessToken,
      body: { tipo: 'texto', texto: TEXTO },
    });
    const id = created.body.source.id;

    const peek = await srv.request('GET', `/vida/sources/${id}`, { token: bruno.accessToken });
    assert.equal(peek.status, 404);
    const approve = await srv.request('POST', `/vida/sources/${id}/approve`, {
      token: bruno.accessToken,
      body: {},
    });
    assert.equal(approve.status, 404);
    const drop = await srv.request('DELETE', `/vida/sources/${id}`, { token: bruno.accessToken });
    assert.equal(drop.status, 404);
    const list = await srv.request('GET', '/vida/sources', { token: bruno.accessToken });
    assert.deepEqual(list.body.sources, []);
  } finally {
    await srv.stop();
  }
});

test('Fontes: 10 por hora por utilizador', async () => {
  const srv = await startTestServer({
    vidaProviders: providers(),
    rateLimitDisabled: false,
  });
  try {
    const user = await registerUser(srv);
    for (let i = 0; i < 10; i += 1) {
      const res = await srv.request('POST', '/vida/sources', {
        token: user.accessToken,
        body: { tipo: 'texto', texto: TEXTO },
      });
      assert.equal(res.status, 201, `fonte ${i + 1} devia entrar`);
    }
    const blocked = await srv.request('POST', '/vida/sources', {
      token: user.accessToken,
      body: { tipo: 'texto', texto: TEXTO },
    });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.error.code, 'rate_limited');
    assert.ok(Number(blocked.headers.get('retry-after')) > 0);
  } finally {
    await srv.stop();
  }
});

test('Fontes: o texto extraído só vai ao Gemini para a proposta', async () => {
  const gemini = fakeGemini();
  const srv = await startTestServer({
    vidaProviders: { extract: fakeExtract(), readDocument: fakeReadDocument(), gemini },
  });
  try {
    const user = await registerUser(srv);
    await srv.request('POST', '/vida/sources', {
      token: user.accessToken,
      body: { tipo: 'artigo', url: 'https://revista.exemplo.ao/ana-silva-2019' },
    });
    assert.equal(gemini.calls.length, 1);
    assert.match(gemini.calls[0], /revista\.exemplo\.ao/);
    assert.match(gemini.calls[0], /primeiro artigo sobre a cidade/);
  } finally {
    await srv.stop();
  }
});
