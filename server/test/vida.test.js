import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, registerUser } from './helpers.js';

/** Tavily falso: responde às quatro frentes sem tocar na internet. */
const fakeTavily = (overrides = {}) => async (options = {}) => {
  if (overrides.fail) throw new Error('sem rede');
  if (options.topic === 'news') {
    return {
      results: [
        {
          title: 'Ana Silva vence prémio de arquitectura',
          url: 'https://jornal.exemplo.ao/ana-silva-premio',
          content: 'A arquitecta Ana Silva venceu o prémio anual da ordem.',
          published_date: '2025-03-04T10:00:00Z',
        },
      ],
      images: [],
    };
  }
  if (options.includeImages) {
    return {
      results: [],
      images: [
        { url: 'https://cdn.exemplo.ao/ana-silva.jpg', description: 'Ana Silva num congresso' },
      ],
    };
  }
  if (options.includeDomains) {
    return {
      results: [
        {
          title: 'Ana Silva — Arquitecta',
          url: 'https://www.linkedin.com/in/anasilva',
          content: 'Perfil profissional de Ana Silva, arquitecta em Luanda.',
        },
      ],
      images: [],
    };
  }
  return {
    results: [
      {
        title: 'Entrevista com Ana Silva',
        url: 'https://revista.exemplo.ao/entrevista-ana-silva',
        content: 'Entrevista longa sobre o trabalho da arquitecta.',
      },
      // Repetido de propósito: tem de ser fundido com o perfil da primeira frente.
      {
        title: 'Ana Silva — Arquitecta',
        url: 'https://www.linkedin.com/in/anasilva',
        content: 'O mesmo perfil, outra frente.',
      },
    ],
    images: [],
  };
};

const fakeGemini = (itens = [], sintese = 'Três resultados públicos sobre a mesma pessoa.') => async () => ({
  sintese,
  itens,
});

const TRIAGE = [
  { id: 'i1', tipo: 'perfil', resumo: 'Perfil profissional de Ana Silva no LinkedIn.', outro: false },
  { id: 'i2', tipo: 'noticia', resumo: 'Notícia de 2025 sobre um prémio de arquitectura.', outro: false },
  // Terceiro resultado é provavelmente outra pessoa: fica na lista, sinalizado.
  { id: 'i3', tipo: 'publicacao', resumo: 'Outra pessoa com o mesmo nome.', outro: true },
  { id: 'i4', tipo: 'imagem', resumo: 'Fotografia de Ana Silva num congresso.', outro: false },
];

test('Vida Digital: sem chaves responde 503 e diz o que falta', async () => {
  const srv = await startTestServer({ tavilyApiKey: '', geminiApiKey: '' });
  try {
    const user = await registerUser(srv);
    const res = await srv.request('POST', '/vida/search', {
      token: user.accessToken,
      body: { fullName: 'Ana Silva' },
    });
    assert.equal(res.status, 503);
    assert.equal(res.body.error.code, 'vida_unavailable');
    assert.deepEqual(res.body.error.details.missing, ['TAVILY_API_KEY', 'GEMINI_API_KEY']);
    const list = await srv.request('GET', '/vida/searches', { token: user.accessToken });
    assert.deepEqual(list.body.searches, []);
  } finally {
    await srv.stop();
  }
});

test('Vida Digital: exige autenticação e nome válido', async () => {
  const srv = await startTestServer({ vidaProviders: { tavily: fakeTavily(), gemini: fakeGemini(TRIAGE) } });
  try {
    const anon = await srv.request('POST', '/vida/search', { body: { fullName: 'Ana Silva' } });
    assert.equal(anon.status, 401);

    const user = await registerUser(srv);
    const short = await srv.request('POST', '/vida/search', {
      token: user.accessToken,
      body: { fullName: 'A' },
    });
    assert.equal(short.status, 422);
    assert.equal(short.body.error.code, 'validation_error');
  } finally {
    await srv.stop();
  }
});

test('Vida Digital: pesquisa nas quatro frentes, deduplica, triagem e grava', async () => {
  const srv = await startTestServer({ vidaProviders: { tavily: fakeTavily(), gemini: fakeGemini(TRIAGE) } });
  try {
    const user = await registerUser(srv);
    const res = await srv.request('POST', '/vida/search', {
      token: user.accessToken,
      body: { fullName: 'Ana Silva', context: 'arquitecta, Luanda, nascida em 1970' },
    });
    assert.equal(res.status, 201);
    const { search, findings, discarded } = res.body;
    assert.equal(search.fullName, 'Ana Silva');
    assert.equal(search.status, 'pronta');
    assert.equal(search.summary, 'Três resultados públicos sobre a mesma pessoa.');
    assert.equal(discarded, 0);
    assert.equal(findings.length, 4);
    assert.equal(search.counts.total, 4);
    assert.equal(search.counts.porMarcar, 4);

    const tipos = findings.map((f) => f.tipo);
    assert.deepEqual(tipos, ['perfil', 'noticia', 'publicacao', 'imagem']);
    const perfil = findings[0];
    assert.equal(perfil.fonte, 'LinkedIn');
    assert.equal(perfil.dominio, 'linkedin.com');
    assert.equal(perfil.veredicto, '');
    assert.equal(perfil.resumo, 'Perfil profissional de Ana Silva no LinkedIn.');
    assert.ok(perfil.url.startsWith('https://'));
    assert.ok(findings[1].dataPublicacao.startsWith('2025-03-04'));
    // O provável homónimo fica guardado e marcado no resumo, para poder ser verificado.
    const homonimo = findings.find((f) => f.resumo.startsWith('Provável homónimo'));
    assert.ok(homonimo, 'o provável homónimo devia continuar na lista');
    assert.equal(homonimo.veredicto, '');
    assert.equal(findings[3].imagemUrl, 'https://cdn.exemplo.ao/ana-silva.jpg');
    assert.ok(findings.every((f) => f.id.startsWith('vf_')));
    assert.equal(search.id.startsWith('vs_'), true);
  } finally {
    await srv.stop();
  }
});

test('Vida Digital: listar, abrir, marcar e apagar', async () => {
  const srv = await startTestServer({ vidaProviders: { tavily: fakeTavily(), gemini: fakeGemini(TRIAGE) } });
  try {
    const user = await registerUser(srv);
    const created = await srv.request('POST', '/vida/search', {
      token: user.accessToken,
      body: { fullName: 'Ana Silva' },
    });
    const { search, findings } = created.body;

    const list = await srv.request('GET', '/vida/searches', { token: user.accessToken });
    assert.equal(list.status, 200);
    assert.equal(list.body.searches.length, 1);
    assert.equal(list.body.searches[0].id, search.id);
    assert.equal(list.body.searches[0].counts.total, 4);

    const one = await srv.request('GET', `/vida/searches/${search.id}`, { token: user.accessToken });
    assert.equal(one.status, 200);
    assert.equal(one.body.findings.length, 4);

    const marked = await srv.request('PATCH', `/vida/findings/${findings[0].id}`, {
      token: user.accessToken,
      body: { veredicto: 'verdadeiro' },
    });
    assert.equal(marked.status, 200);
    assert.equal(marked.body.finding.veredicto, 'verdadeiro');
    assert.ok(marked.body.finding.marcadoEm);

    const reloaded = await srv.request('GET', `/vida/searches/${search.id}`, {
      token: user.accessToken,
    });
    assert.equal(reloaded.body.findings[0].veredicto, 'verdadeiro');
    assert.equal(reloaded.body.search.counts.verdadeiro, 1);
    assert.equal(reloaded.body.search.counts.porMarcar, 3);

    const cleared = await srv.request('PATCH', `/vida/findings/${findings[0].id}`, {
      token: user.accessToken,
      body: { veredicto: '' },
    });
    assert.equal(cleared.status, 200);
    assert.equal(cleared.body.finding.veredicto, '');
    assert.equal(cleared.body.finding.marcadoEm, '');

    const invalid = await srv.request('PATCH', `/vida/findings/${findings[0].id}`, {
      token: user.accessToken,
      body: { veredicto: 'talvez' },
    });
    assert.equal(invalid.status, 422);

    const removed = await srv.request('DELETE', `/vida/searches/${search.id}`, {
      token: user.accessToken,
    });
    assert.equal(removed.status, 204);
    const gone = await srv.request('GET', `/vida/searches/${search.id}`, {
      token: user.accessToken,
    });
    assert.equal(gone.status, 404);
    const after = await srv.request('GET', '/vida/searches', { token: user.accessToken });
    assert.deepEqual(after.body.searches, []);
  } finally {
    await srv.stop();
  }
});

test('Vida Digital: outro utilizador não vê nem altera', async () => {
  const srv = await startTestServer({ vidaProviders: { tavily: fakeTavily(), gemini: fakeGemini(TRIAGE) } });
  try {
    const ana = await registerUser(srv, 'ana@exemplo.ao');
    const bruno = await registerUser(srv, 'bruno@exemplo.ao');
    const created = await srv.request('POST', '/vida/search', {
      token: ana.accessToken,
      body: { fullName: 'Ana Silva' },
    });
    const { search, findings } = created.body;

    const peek = await srv.request('GET', `/vida/searches/${search.id}`, { token: bruno.accessToken });
    assert.equal(peek.status, 404);
    const touch = await srv.request('PATCH', `/vida/findings/${findings[0].id}`, {
      token: bruno.accessToken,
      body: { veredicto: 'falso' },
    });
    assert.equal(touch.status, 404);
    const drop = await srv.request('DELETE', `/vida/searches/${search.id}`, {
      token: bruno.accessToken,
    });
    assert.equal(drop.status, 404);
    const brunoList = await srv.request('GET', '/vida/searches', { token: bruno.accessToken });
    assert.deepEqual(brunoList.body.searches, []);
  } finally {
    await srv.stop();
  }
});

test('Vida Digital: endereços perigosos não entram e fornecedor em baixo dá 502', async () => {
  const perigoso = async (options = {}) => ({
    results: [
      { title: 'Perfil', url: 'javascript:alert(1)', content: 'mau' },
      { title: 'Perfil bom', url: 'https://exemplo.ao/ana', content: 'bom' },
    ],
    images: options.includeImages ? [{ url: 'data:image/png;base64,AAAA', description: 'x' }] : [],
  });
  const srv = await startTestServer({
    vidaProviders: { tavily: perigoso, gemini: fakeGemini([]) },
  });
  try {
    const user = await registerUser(srv);
    const res = await srv.request('POST', '/vida/search', {
      token: user.accessToken,
      body: { fullName: 'Ana Silva' },
    });
    assert.equal(res.status, 201);
    assert.ok(res.body.findings.length >= 1);
    assert.ok(res.body.findings.every((f) => f.url.startsWith('https://') || f.url.startsWith('http://')));
    assert.equal(res.body.findings.some((f) => f.url.startsWith('data:')), false);
  } finally {
    await srv.stop();
  }

  const down = await startTestServer({
    vidaProviders: { tavily: fakeTavily({ fail: true }), gemini: fakeGemini([]) },
  });
  try {
    const user = await registerUser(down);
    const res = await down.request('POST', '/vida/search', {
      token: user.accessToken,
      body: { fullName: 'Ana Silva' },
    });
    assert.equal(res.status, 502);
    assert.equal(res.body.error.code, 'provider_error');
    const list = await down.request('GET', '/vida/searches', { token: user.accessToken });
    assert.deepEqual(list.body.searches, []);
  } finally {
    await down.stop();
  }
});

test('Vida Digital: sem Gemini a pesquisa é parcial, nunca inventada', async () => {
  const semTriagem = async () => {
    throw new Error('gemini em baixo');
  };
  const srv = await startTestServer({
    vidaProviders: { tavily: fakeTavily(), gemini: semTriagem },
  });
  try {
    const user = await registerUser(srv);
    const res = await srv.request('POST', '/vida/search', {
      token: user.accessToken,
      body: { fullName: 'Ana Silva' },
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.search.status, 'parcial');
    assert.equal(res.body.findings.length, 4);
    assert.ok(res.body.failed.includes('triagem'));
    // Sem triagem, os resumos são só o trecho devolvido pela pesquisa.
    assert.ok(res.body.findings.every((f) => f.veredicto === ''));
  } finally {
    await srv.stop();
  }
});
