// Livro do zero com briefing (§25) e livros já escritos na biblioteca (§25.3).
import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, registerUser } from './helpers.js';
import { dividirEmCapitulos, normalizarBriefing } from '../src/books/index.js';

const fakeGemini = (over = {}) => {
  const prompts = [];
  const fn = async (prompt) => {
    prompts.push(prompt);
    if (over.erro) throw over.erro;
    if (over.resposta) return over.resposta;
    return { capitulos: [{ titulo: 'Tudo começa em Luanda', resumo: 'A partida.' }] };
  };
  fn.prompts = prompts;
  return fn;
};

test('Livro do zero: briefing vazio é recusado, tema é obrigatório', async () => {
  const srv = await startTestServer({ booksProviders: { gemini: fakeGemini() } });
  try {
    const user = await registerUser(srv);
    const semTema = await srv.request('POST', '/books', {
      token: user.accessToken,
      body: { categoria: 'personalizado', titulo: 'O meu livro', briefing: { tom: 'sobrio' } },
    });
    assert.equal(semTema.status, 422);
    assert.match(semTema.body.error.details.fields.briefing, /sobre o que é/);
  } finally {
    await srv.stop();
  }
});

test('Livro do zero: o briefing entra no índice e fica guardado', async () => {
  const gemini = fakeGemini();
  const srv = await startTestServer({ booksProviders: { gemini } });
  try {
    const user = await registerUser(srv);
    const criado = await srv.request('POST', '/books', {
      token: user.accessToken,
      body: {
        categoria: 'personalizado',
        titulo: 'Cartas que nunca enviei',
        paginas: 40,
        briefing: {
          tema: 'Cartas a pessoas que já morreram.',
          publico: 'A minha família',
          tom: 'literario',
          incluir: 'A minha mãe e a minha irmã.',
          excluir: 'Nada do trabalho.',
        },
      },
    });
    assert.equal(criado.status, 201, JSON.stringify(criado.body));
    assert.equal(criado.body.book.categoria, 'personalizado');
    assert.equal(criado.body.book.categoriaNome, 'Livro do zero');

    const indice = await srv.request('POST', `/books/${criado.body.book.id}/outline`, {
      token: user.accessToken,
      body: {},
    });
    assert.equal(indice.status, 200, JSON.stringify(indice.body));
    const prompt = gemini.prompts[0];
    assert.match(prompt, /Briefing do autor/);
    assert.match(prompt, /Cartas a pessoas que já morreram/);
    assert.match(prompt, /Nada do trabalho/);
    assert.match(prompt, /A minha mãe e a minha irmã/);
  } finally {
    await srv.stop();
  }
});

test('As 12 categorias continuam a ser 12 na lista pública', async () => {
  const srv = await startTestServer();
  try {
    const res = await srv.request('GET', '/books/categories');
    assert.equal(res.status, 200);
    assert.equal(res.body.categories.length, 12);
    assert.ok(!res.body.categories.some((c) => c.id === 'personalizado'));
  } finally {
    await srv.stop();
  }
});

test('Livro trazido: entra dividido em capítulos e aprovado', async () => {
  const srv = await startTestServer();
  try {
    const user = await registerUser(srv);
    const texto = [
      'Capítulo 1',
      '',
      'A casa era de adobe, com um poço ao fundo e a mãe à porta.',
      '',
      'Havia também uma mangueira que dava sombra a toda a rua.',
      '',
      'Capítulo 2',
      '',
      'Depois fui para Luanda trabalhar no armazém do senhor Alfredo.',
    ].join('\n');
    const res = await srv.request('POST', '/books/import', {
      token: user.accessToken,
      body: { titulo: 'A minha vida', texto },
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.book.categoria, 'importado');
    assert.equal(res.body.book.categoriaNome, 'Livro trazido');
    assert.equal(res.body.book.estado, 'aprovado');
    assert.equal(res.body.book.capitulos.total, 2);

    const detalhe = await srv.request('GET', `/books/${res.body.book.id}`, {
      token: user.accessToken,
    });
    assert.equal(detalhe.body.chapters.length, 2);
    assert.match(detalhe.body.chapters[0].texto, /poço ao fundo/);
    assert.match(detalhe.body.chapters[1].texto, /senhor Alfredo/);

    const lista = await srv.request('GET', '/books', { token: user.accessToken });
    assert.equal(lista.body.books.length, 1);
  } finally {
    await srv.stop();
  }
});

test('Livro trazido: curto demais ou sem sessão não entra', async () => {
  const srv = await startTestServer();
  try {
    const user = await registerUser(srv);
    const curto = await srv.request('POST', '/books/import', {
      token: user.accessToken,
      body: { titulo: 'Curto', texto: 'Pouco texto.' },
    });
    assert.equal(curto.status, 422);
    const semSessao = await srv.request('POST', '/books/import', {
      body: { titulo: 'X', texto: 'a'.repeat(300) },
    });
    assert.equal(semSessao.status, 401);
  } finally {
    await srv.stop();
  }
});

test('dividirEmCapitulos: títulos, maiúsculas e partes sem títulos', () => {
  const comTitulos = dividirEmCapitulos(
    ['# A casa', 'Texto da casa.', '', '## A escola', 'Texto da escola.'].join('\n'),
  );
  assert.deepEqual(
    comTitulos.map((c) => c.titulo),
    ['A casa', 'A escola'],
  );

  const maiusculas = dividirEmCapitulos(
    ['A CASA DE ADOBE', 'Era uma casa.', '', 'O PRIMEIRO EMPREGO', 'Fui trabalhar.'].join('\n'),
  );
  assert.deepEqual(
    maiusculas.map((c) => c.titulo),
    ['A CASA DE ADOBE', 'O PRIMEIRO EMPREGO'],
  );

  const paragrafos = Array.from({ length: 30 }, (_, i) => `Parágrafo ${i} com algumas palavras.`);
  const partes = dividirEmCapitulos(paragrafos.join('\n\n'), { palavrasPorParte: 40 });
  assert.ok(partes.length > 2);
  assert.equal(partes[0].titulo, 'Parte 1');

  // «Capítulo 3» sozinho não vira título duplicado.
  const numerados = dividirEmCapitulos('Capítulo 1\n\nUm.\n\nCapítulo 2\n\nDois.');
  assert.deepEqual(
    numerados.map((c) => c.titulo),
    ['', ''],
  );
});

test('normalizarBriefing recusa o vazio e guarda o que interessa', () => {
  assert.equal(normalizarBriefing(null), null);
  assert.equal(normalizarBriefing({ tom: 'afetuoso' }), null);
  const briefing = normalizarBriefing({
    tema: 'A minha vida em Luanda',
    tom: 'inexistente',
    incluir: 'x'.repeat(5000),
  });
  assert.equal(briefing.tom, 'afetuoso');
  assert.equal(briefing.incluir.length, 2000);
});
