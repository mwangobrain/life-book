import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, registerUser } from './helpers.js';

const PARAGRAFO =
  'A casa tinha um quintal comprido e um poço ao fundo. Naquele tempo as ruas não tinham nome e as pessoas conheciam-se todas pelo apelido da família. ';

const TEXTO_CAPITULO = `${PARAGRAFO.repeat(20)}Foi assim que aprendi a ler o mundo.`;

const guiaoPadrao = () => ({
  capitulos: [
    { titulo: 'A casa do quintal', resumo: 'A infância na casa dos avós.' },
    { titulo: 'A escola da missão', resumo: 'Aprender a ler aos seis anos.' },
    { titulo: 'O primeiro ofício', resumo: 'O trabalho na oficina do pai.' },
    { titulo: 'O que mudou', resumo: 'A cidade de hoje comparada com a de então.' },
  ],
});

/** Gemini falso: índice ou capítulo, conforme o que o prompt pede. */
const fakeGemini = (overrides = {}) => {
  const calls = [];
  const fn = async (prompt) => {
    calls.push(prompt);
    if (prompt.includes('{"capitulos"')) {
      if (overrides.indiceInvalido) return { capitulos: [] };
      const capitulos = overrides.capitulos || guiaoPadrao().capitulos;
      return { capitulos };
    }
    return { texto: overrides.texto || TEXTO_CAPITULO };
  };
  fn.calls = calls;
  return fn;
};

const providers = (overrides = {}) => ({ gemini: fakeGemini(overrides) });

const criarLivro = (srv, token, extra = {}) =>
  srv.request('POST', '/books', {
    token,
    body: { categoria: 'memorias-netos', titulo: 'Memórias para os netos', paginas: 40, ...extra },
  });

async function livroComIndice(srv, token, gemini, overrides = {}) {
  const created = await criarLivro(srv, token, overrides);
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.book.id;
  const outline = await srv.request('POST', `/books/${id}/outline`, { token, body: {} });
  assert.equal(outline.status, 200, JSON.stringify(outline.body));
  return { id, outline };
}

test('Livros: pelo menos 12 categorias, cada uma com público, estrutura e fontes', async () => {
  const srv = await startTestServer();
  try {
    const res = await srv.request('GET', '/books/categories');
    assert.equal(res.status, 200);
    const categorias = res.body.categories;
    assert.ok(categorias.length >= 12, `esperava 12+, veio ${categorias.length}`);
    const ids = new Set();
    categorias.forEach((c) => {
      assert.ok(c.id && !ids.has(c.id), `categoria ${c.id} repetida`);
      ids.add(c.id);
      assert.ok(c.nome.length > 3, `${c.id}: nome`);
      assert.ok(c.descricao.length > 20, `${c.id}: descrição`);
      assert.ok(c.publico.length > 3, `${c.id}: público`);
      assert.ok(c.estrutura.length >= 3, `${c.id}: estrutura sugerida`);
      c.estrutura.forEach((e) => assert.ok(e.titulo && e.proposito, `${c.id}: parte sem propósito`));
      assert.ok(c.fontes.length >= 1, `${c.id}: fontes usadas`);
      c.fontes.forEach((f) => assert.ok(f.id && f.nome));
      assert.equal(typeof c.privado, 'boolean');
      assert.equal(typeof c.ficcao, 'boolean');
      assert.equal(c.prompt, undefined, 'o prompt interno não sai na API');
    });
    assert.ok(ids.has('diario-privado'));
    assert.ok(ids.has('cartas-futuro'));
    assert.ok(ids.has('ficcao-inspirada'));
    assert.equal(categorias.find((c) => c.id === 'diario-privado').privado, true);
    assert.equal(categorias.find((c) => c.id === 'cartas-futuro').privado, true);
    assert.equal(categorias.find((c) => c.id === 'ficcao-inspirada').ficcao, true);
  } finally {
    await srv.stop();
  }
});

test('Livros: criar, propor índice, escrever capítulo, editar e aprovar', async () => {
  const gemini = fakeGemini();
  const srv = await startTestServer({ booksProviders: { gemini } });
  try {
    const user = await registerUser(srv);
    const created = await criarLivro(srv, user.accessToken);
    assert.equal(created.status, 201);
    const book = created.body.book;
    assert.equal(book.categoria, 'memorias-netos');
    assert.equal(book.estado, 'rascunho');
    assert.equal(book.privado, false);
    assert.deepEqual(book.fontes, ['memorias', 'pessoas', 'bens', 'vida']);
    assert.deepEqual(book.etapas, []);
    assert.deepEqual(book.capitulos, { total: 0, escritos: 0, palavras: 0 });

    // Índice: o Gemini propõe, o servidor grava os capítulos por ordem.
    const outline = await srv.request('POST', `/books/${book.id}/outline`, { token: user.accessToken, body: {} });
    assert.equal(outline.status, 200);
    assert.equal(outline.body.chapters.length, 4);
    assert.equal(outline.body.chapters[0].titulo, 'A casa do quintal');
    assert.equal(outline.body.chapters[0].estado, 'vazio');
    assert.equal(outline.body.chapters[0].temTexto, false);

    // Capítulo: escrito pelo Gemini e guardado; o livro passa a em edição.
    const chapter = await srv.request('POST', `/books/${book.id}/chapters/1/generate`, {
      token: user.accessToken,
      body: {},
    });
    assert.equal(chapter.status, 200, JSON.stringify(chapter.body));
    assert.equal(chapter.body.chapter.numero, 1);
    assert.equal(chapter.body.chapter.estado, 'gerado');
    assert.equal(chapter.body.chapter.guardado, true);
    assert.ok(chapter.body.chapter.palavras > 100);
    assert.match(chapter.body.chapter.texto, /A casa tinha um quintal/);
    assert.equal(chapter.body.book.estado, 'em_edicao');

    // A edição do utilizador é a final.
    const textoEditado = `${TEXTO_CAPITULO}\n\nCorrigi o nome do avô: era o avô Chico.`;
    const edited = await srv.request('PATCH', `/books/${book.id}/chapters/1`, {
      token: user.accessToken,
      body: { titulo: 'A casa do avô Chico', texto: textoEditado },
    });
    assert.equal(edited.status, 200);
    assert.equal(edited.body.chapter.estado, 'revisto');
    assert.equal(edited.body.chapter.titulo, 'A casa do avô Chico');
    assert.match(edited.body.chapter.texto, /avô Chico/);

    // Aprovar com capítulos por escrever é recusado com a lista do que falta.
    const cedo = await srv.request('PATCH', `/books/${book.id}`, {
      token: user.accessToken,
      body: { estado: 'aprovado' },
    });
    assert.equal(cedo.status, 422);
    assert.equal(cedo.body.error.code, 'book_incomplete');
    assert.deepEqual(cedo.body.error.details.capitulos, [2, 3, 4]);

    for (const n of [2, 3, 4]) {
      const escrito = await srv.request('POST', `/books/${book.id}/chapters/${n}/generate`, {
        token: user.accessToken,
        body: {},
      });
      assert.equal(escrito.status, 200);
    }
    const aprovado = await srv.request('PATCH', `/books/${book.id}`, {
      token: user.accessToken,
      body: { estado: 'aprovado' },
    });
    assert.equal(aprovado.status, 200);
    assert.equal(aprovado.body.book.estado, 'aprovado');
    assert.ok(aprovado.body.book.aprovadoEm);

    // Aprovado é fechado: nem capítulos nem o livro se alteram.
    const depois = await srv.request('PATCH', `/books/${book.id}/chapters/2`, {
      token: user.accessToken,
      body: { texto: 'Outro texto.' },
    });
    assert.equal(depois.status, 409);
    assert.equal(depois.body.error.code, 'book_locked');
    const outraVez = await srv.request('PATCH', `/books/${book.id}`, {
      token: user.accessToken,
      body: { titulo: 'Outro título' },
    });
    assert.equal(outraVez.status, 409);

    // E o índice também já não se refaz.
    const indiceTarde = await srv.request('POST', `/books/${book.id}/outline`, {
      token: user.accessToken,
      body: {},
    });
    assert.equal(indiceTarde.status, 409);

    const lista = await srv.request('GET', '/books', { token: user.accessToken });
    assert.equal(lista.status, 200);
    assert.equal(lista.body.books.length, 1);
    assert.equal(lista.body.books[0].capitulos.escritos, 4);
  } finally {
    await srv.stop();
  }
});

test('Livros: o material do acervo vai ao prompt mas nunca é gravado', async () => {
  const gemini = fakeGemini();
  const srv = await startTestServer({ booksProviders: { gemini } });
  try {
    const user = await registerUser(srv);
    const material = {
      memorias: [
        {
          titulo: 'O poço do quintal',
          etapa: 'infantil',
          data: '1954-06-01',
          narrativa: 'A minha mãe proibiu-nos de chegar ao poço e eu fui lá na mesma. Segredo de família.',
          lugar: 'Chaves',
        },
      ],
      pessoas: [{ nome: 'Avô Chico', relacao: 'avô', notas: 'Foi ferreiro toda a vida.' }],
      bens: [{ etiqueta: 'Relógio do avô', categoria: 'herança', descricao: 'Um relógio de bolso.' }],
      vida: [{ titulo: 'Entrevista ao jornal local', fonte: 'Jornal de Chaves', resumo: 'Falou do ofício.' }],
    };
    const created = await criarLivro(srv, user.accessToken);
    const id = created.body.book.id;
    const outline = await srv.request('POST', `/books/${id}/outline`, {
      token: user.accessToken,
      body: { material },
    });
    assert.equal(outline.status, 200);
    assert.match(gemini.calls[0], /O poço do quintal/);
    assert.match(gemini.calls[0], /Avô Chico/);

    await srv.request('POST', `/books/${id}/chapters/2/generate`, {
      token: user.accessToken,
      body: { material, anterior: 'Ficámos a olhar para o quintal.' },
    });
    assert.match(gemini.calls[1], /proibiu-nos de chegar ao poço/);
    assert.match(gemini.calls[1], /Ficámos a olhar para o quintal/);

    // O acervo não fica na base de dados: só o que o Gemini escreveu.
    const guardado = JSON.stringify({
      books: srv.db.prepare('SELECT * FROM books').all(),
      chapters: srv.db.prepare('SELECT * FROM book_chapters').all(),
    });
    assert.doesNotMatch(guardado, /Segredo de família/);
    assert.doesNotMatch(guardado, /Foi ferreiro toda a vida/);
  } finally {
    await srv.stop();
  }
});

test('Livros privados: o diário fica cifrado e o servidor nunca guarda o texto', async () => {
  const gemini = fakeGemini();
  const srv = await startTestServer({ booksProviders: { gemini } });
  try {
    const user = await registerUser(srv);
    const created = await srv.request('POST', '/books', {
      token: user.accessToken,
      body: { categoria: 'diario-privado', titulo: 'Diário', paginas: 30 },
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.book.privado, true);
    const id = created.body.book.id;

    const outline = await srv.request('POST', `/books/${id}/outline`, {
      token: user.accessToken,
      body: {},
    });
    assert.equal(outline.status, 200);
    // O índice volta para o cliente selar; no servidor não fica nenhum título.
    assert.ok(outline.body.chapters[0].titulo.startsWith('A casa'));
    const linha = srv.db
      .prepare('SELECT titulo, resumo FROM book_chapters WHERE book_id = ? AND numero = 1')
      .get(id);
    assert.equal(linha.titulo, '');
    assert.equal(linha.resumo, '');

    const gerado = await srv.request('POST', `/books/${id}/chapters/1/generate`, {
      token: user.accessToken,
      body: {},
    });
    assert.equal(gerado.status, 200);
    assert.equal(gerado.body.chapter.guardado, false);
    assert.ok(gerado.body.chapter.texto.length > 100);
    const semTexto = srv.db
      .prepare('SELECT texto, palavras FROM book_chapters WHERE book_id = ? AND numero = 1')
      .get(id);
    assert.equal(semTexto.texto, '', 'nada em claro no servidor');
    assert.ok(semTexto.palavras > 0, 'a contagem fica para o índice');

    // Texto em claro num livro privado é recusado.
    const claro = await srv.request('PATCH', `/books/${id}/chapters/1`, {
      token: user.accessToken,
      body: { texto: 'Escrevi isto em claro.' },
    });
    assert.equal(claro.status, 422);

    // A cifra do cliente é o que fica.
    const cifrado = { v: 1, alg: 'AES-GCM', iterations: 310000, salt: 'c2FsdA==', iv: 'aXY=', ct: 'Y3Q=' };
    const selado = await srv.request('PATCH', `/books/${id}/chapters/1`, {
      token: user.accessToken,
      body: { cifrado, palavras: 180 },
    });
    assert.equal(selado.status, 200, JSON.stringify(selado.body));
    assert.equal(selado.body.chapter.estado, 'revisto');
    assert.equal(selado.body.chapter.palavras, 180);
    assert.deepEqual(selado.body.chapter.cifrado, cifrado);

    const detalhe = await srv.request('GET', `/books/${id}`, { token: user.accessToken });
    assert.equal(detalhe.body.chapters[0].texto, '');
    assert.deepEqual(detalhe.body.chapters[0].cifrado, cifrado);
    assert.equal(detalhe.body.chapters[0].temTexto, true);
  } finally {
    await srv.stop();
  }
});

test('Livros: 25 capítulos, 2500 palavras por capítulo e o corte do que é a mais', async () => {
  const capitulos = Array.from({ length: 30 }, (_, i) => ({
    titulo: `Capítulo ${i + 1}`,
    resumo: `Parte ${i + 1}`,
  }));
  const gigante = Array.from({ length: 3000 }, (_, i) => `palavra${i}`).join(' ');
  const gemini = fakeGemini({ capitulos, texto: gigante });
  const srv = await startTestServer({ booksProviders: { gemini } });
  try {
    const user = await registerUser(srv);
    const created = await srv.request('POST', '/books', {
      token: user.accessToken,
      body: { categoria: 'cronologia-comentada', titulo: 'A vida em datas', paginas: 400 },
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.book.paginas, 400);
    const id = created.body.book.id;

    // 400 páginas pedem 25 capítulos: o excesso do modelo não entra.
    const outline = await srv.request('POST', `/books/${id}/outline`, {
      token: user.accessToken,
      body: {},
    });
    assert.equal(outline.status, 200);
    assert.equal(outline.body.chapters.length, 25);

    const capitulo = await srv.request('POST', `/books/${id}/chapters/1/generate`, {
      token: user.accessToken,
      body: {},
    });
    assert.equal(capitulo.status, 200);
    assert.equal(capitulo.body.chapter.palavras, 2500);
    assert.equal(capitulo.body.chapter.truncado, true);

    // Uma edição acima do limite é recusada (o texto não é cortado às escondidas).
    const grande = Array.from({ length: 2600 }, () => 'palavra').join(' ');
    const recusado = await srv.request('PATCH', `/books/${id}/chapters/2`, {
      token: user.accessToken,
      body: { texto: grande },
    });
    assert.equal(recusado.status, 422);
    assert.match(recusado.body.error.details.fields.texto, /2500 palavras/);

    // Páginas fora do intervalo nem entram.
    const mau = await srv.request('POST', '/books', {
      token: user.accessToken,
      body: { categoria: 'memorias-netos', titulo: 'Curto', paginas: 2 },
    });
    assert.equal(mau.status, 422);
    const inexistente = await srv.request('POST', '/books', {
      token: user.accessToken,
      body: { categoria: 'nao-existe', titulo: 'Nada' },
    });
    assert.equal(inexistente.status, 422);
  } finally {
    await srv.stop();
  }
});

test('Livros: 5 gerações por hora por utilizador', async () => {
  const gemini = fakeGemini();
  const srv = await startTestServer({ booksProviders: { gemini }, rateLimitDisabled: false });
  try {
    const user = await registerUser(srv);
    const created = await criarLivro(srv, user.accessToken);
    const id = created.body.book.id;
    // O índice conta como uma geração: sobram quatro para capítulos.
    const outline = await srv.request('POST', `/books/${id}/outline`, {
      token: user.accessToken,
      body: {},
    });
    assert.equal(outline.status, 200);
    for (const n of [1, 2, 3, 4]) {
      const res = await srv.request('POST', `/books/${id}/chapters/${n}/generate`, {
        token: user.accessToken,
        body: {},
      });
      assert.equal(res.status, 200, `geração ${n} devia entrar`);
    }
    const bloqueado = await srv.request('POST', `/books/${id}/chapters/4/generate`, {
      token: user.accessToken,
      body: {},
    });
    assert.equal(bloqueado.status, 429);
    assert.equal(bloqueado.body.error.code, 'rate_limited');
    assert.ok(Number(bloqueado.headers.get('retry-after')) > 0);
  } finally {
    await srv.stop();
  }
});

test('Livros: sem índice não há capítulos e sem chave responde 503', async () => {
  const srv = await startTestServer({ booksProviders: providers() });
  try {
    const user = await registerUser(srv);
    const created = await criarLivro(srv, user.accessToken);
    const id = created.body.book.id;
    const cedo = await srv.request('POST', `/books/${id}/chapters/1/generate`, {
      token: user.accessToken,
      body: {},
    });
    assert.equal(cedo.status, 409);
    assert.equal(cedo.body.error.code, 'book_no_outline');
    const fora = await srv.request('POST', `/books/${id}/chapters/26/generate`, {
      token: user.accessToken,
      body: {},
    });
    assert.equal(fora.status, 422);
  } finally {
    await srv.stop();
  }

  const semChave = await startTestServer({ tavilyApiKey: '', geminiApiKey: '' });
  try {
    const user = await registerUser(semChave);
    const created = await criarLivro(semChave, user.accessToken);
    const outline = await semChave.request('POST', `/books/${created.body.book.id}/outline`, {
      token: user.accessToken,
      body: {},
    });
    assert.equal(outline.status, 503);
    assert.equal(outline.body.error.code, 'books_unavailable');
    assert.deepEqual(outline.body.error.details.missing, ['GEMINI_API_KEY']);
  } finally {
    await semChave.stop();
  }
});

test('Livros: índice ilegível do fornecedor é 502 e não grava nada', async () => {
  const srv = await startTestServer({ booksProviders: providers({ indiceInvalido: true }) });
  try {
    const user = await registerUser(srv);
    const created = await criarLivro(srv, user.accessToken);
    const id = created.body.book.id;
    const outline = await srv.request('POST', `/books/${id}/outline`, {
      token: user.accessToken,
      body: {},
    });
    assert.equal(outline.status, 502);
    assert.equal(outline.body.error.code, 'provider_error');
    const capitulos = srv.db.prepare('SELECT COUNT(*) AS n FROM book_chapters WHERE book_id = ?').get(id).n;
    assert.equal(capitulos, 0);
    const livro = await srv.request('GET', `/books/${id}`, { token: user.accessToken });
    assert.equal(livro.body.book.estado, 'rascunho');
  } finally {
    await srv.stop();
  }
});

test('Livros: cada utilizador só vê e altera os seus', async () => {
  const srv = await startTestServer({ booksProviders: providers() });
  try {
    const ana = await registerUser(srv, 'ana@exemplo.ao');
    const bruno = await registerUser(srv, 'bruno@exemplo.ao');
    const { id } = await livroComIndice(srv, ana.accessToken);

    const espreita = await srv.request('GET', `/books/${id}`, { token: bruno.accessToken });
    assert.equal(espreita.status, 404);
    const gera = await srv.request('POST', `/books/${id}/chapters/1/generate`, {
      token: bruno.accessToken,
      body: {},
    });
    assert.equal(gera.status, 404);
    const edita = await srv.request('PATCH', `/books/${id}/chapters/1`, {
      token: bruno.accessToken,
      body: { texto: 'Isto não é meu.' },
    });
    assert.equal(edita.status, 404);
    const apaga = await srv.request('DELETE', `/books/${id}`, { token: bruno.accessToken });
    assert.equal(apaga.status, 404);
    const lista = await srv.request('GET', '/books', { token: bruno.accessToken });
    assert.deepEqual(lista.body.books, []);

    // A dona continua a ver o livro inteiro.
    const dela = await srv.request('GET', `/books/${id}`, { token: ana.accessToken });
    assert.equal(dela.status, 200);
    assert.equal(dela.body.chapters.length, 4);

    const apagado = await srv.request('DELETE', `/books/${id}`, { token: ana.accessToken });
    assert.equal(apagado.status, 204);
    const capítulos = srv.db.prepare('SELECT COUNT(*) AS n FROM book_chapters WHERE book_id = ?').get(id).n;
    assert.equal(capítulos, 0, 'apagar o livro apaga os capítulos');
  } finally {
    await srv.stop();
  }
});
