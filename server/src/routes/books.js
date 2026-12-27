// Livros — contrato §14: categorias, criação, índice, capítulos, edição e exportação.
// Os livros privados (diário, cartas) nunca têm texto em claro aqui: o servidor só
// guarda a cifra que o cliente manda (§14.4).
import { nowIso, randomId } from '../crypto.js';
import { errors } from '../errors.js';
import { isIntInRange, isNonEmptyString } from '../http.js';
import { requireUser } from './auth.js';
import { FONTE_IDS, categoriaById, publicCategorias } from '../books/categories.js';
import {
  MAX_CAPITULOS,
  MAX_INSTRUCAO,
  MAX_PAGINAS,
  MIN_PAGINAS,
  contarPalavras,
  dividirEmCapitulos,
  normalizarBriefing,
} from '../books/index.js';

const MAX_TITULO = 120;
const MAX_PUBLICO = 120;
const MAX_TITULO_CAPITULO = 90;
const MAX_RESUMO = 400;
const MAX_CIFRA = 120000;
const MAX_LIVROS = 50;

/** Limite de palavras por capítulo (configurável no servidor, §14.5). */
const limiteDePalavras = (ctx) => ctx.config.bookMaxChapterWords || 2500;

const parseFontes = (raw) => {
  try {
    const lista = JSON.parse(raw || '[]');
    return Array.isArray(lista) ? lista.filter((f) => FONTE_IDS.includes(f)) : [];
  } catch {
    return [];
  }
};

const parseEtapas = (raw) => {
  try {
    const lista = JSON.parse(raw || '[]');
    return Array.isArray(lista) ? lista.filter((e) => typeof e === 'string' && e.length <= 40) : [];
  } catch {
    return [];
  }
};

/** O briefing editorial guardado no livro (§25), ou `null`. */
function parseBriefing(raw) {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw);
    return data && typeof data === 'object' ? data : null;
  } catch {
    return null;
  }
}

function countsOf(chapters) {
  return {
    total: chapters.length,
    escritos: chapters.filter((c) => c.texto || c.cifrado).length,
    palavras: chapters.reduce((soma, c) => soma + (c.palavras || 0), 0),
  };
}

export function publicBook(row, chapters) {
  const categoria = categoriaById(row.categoria);
  return {
    id: row.id,
    categoria: row.categoria,
    categoriaNome: categoria ? categoria.nome : row.categoria,
    titulo: row.titulo,
    publico: row.publico,
    paginas: row.paginas,
    fontes: parseFontes(row.fontes_json),
    etapas: parseEtapas(row.etapas_json),
    estado: row.estado,
    privado: Boolean(row.privado),
    ficcao: Boolean(row.ficcao),
    criadoEm: row.criado_em,
    atualizadoEm: row.atualizado_em,
    aprovadoEm: row.aprovado_em || '',
    capitulos: countsOf(chapters),
  };
}

function parseCifra(raw) {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw);
    return data && typeof data === 'object' ? data : null;
  } catch {
    return null;
  }
}

export function publicChapter(row, privado) {
  const chapter = {
    numero: row.numero,
    palavras: row.palavras,
    estado: row.estado,
    ficcao: Boolean(row.ficcao),
    temTexto: Boolean(row.texto || row.cifrado),
    atualizadoEm: row.atualizado_em,
  };
  if (privado) {
    chapter.titulo = '';
    chapter.resumo = '';
    chapter.texto = '';
    chapter.cifrado = parseCifra(row.cifrado);
  } else {
    chapter.titulo = row.titulo;
    chapter.resumo = row.resumo;
    chapter.texto = row.texto;
  }
  return chapter;
}

const chaptersOf = (db, bookId) =>
  db.prepare('SELECT * FROM book_chapters WHERE book_id = ? ORDER BY numero').all(bookId);

const ownedBook = (db, userId, id) =>
  db.prepare('SELECT * FROM books WHERE id = ? AND user_id = ?').get(id, userId);

function requireBook(ctx, user) {
  const row = ownedBook(ctx.db, user.id, ctx.params.id);
  if (!row) throw errors.notFound('Livro não encontrado.');
  return row;
}

function validarCifra(valor) {
  const envelope = valor && typeof valor === 'object' ? valor : null;
  if (
    !envelope ||
    typeof envelope.salt !== 'string' ||
    typeof envelope.iv !== 'string' ||
    typeof envelope.ct !== 'string' ||
    !envelope.salt ||
    !envelope.iv ||
    !envelope.ct
  ) {
    throw errors.validationError('Dados inválidos.', {
      cifrado: 'Envelope cifrado do cliente (salt, iv, ct).',
    });
  }
  const json = JSON.stringify(envelope);
  if (json.length > MAX_CIFRA) {
    throw errors.payloadTooLarge('O capítulo cifrado é demasiado grande.');
  }
  return json;
}

/** GET /api/v1/books/categories — as 12 categorias, sem autenticação. */
export async function listCategories() {
  return { status: 200, body: { categories: publicCategorias() } };
}

/** POST /api/v1/books */
export async function createBook(ctx) {
  const user = requireUser(ctx);
  const quotas = ctx.quotas();
  quotas.exigir('livrosIa');
  quotas.verificar('livrosIa');
  const body = ctx.body || {};
  const categoria = categoriaById(String(body.categoria || ''));
  if (!categoria) {
    throw errors.validationError('Dados inválidos.', { categoria: 'Categoria desconhecida.' });
  }
  // Livro do zero (§25): o formulário editorial é o que manda no índice e nos capítulos.
  let briefing = null;
  if (categoria.id === 'personalizado') {
    briefing = normalizarBriefing(body.briefing);
    if (!briefing || !briefing.tema) {
      throw errors.validationError('Dados inválidos.', {
        briefing: 'Diz sobre o que é o livro: sem isso não há como propor um índice.',
      });
    }
  }
  if (!isNonEmptyString(body.titulo, 1, MAX_TITULO)) {
    throw errors.validationError('Dados inválidos.', { titulo: `1–${MAX_TITULO} caracteres.` });
  }
  const publico = body.publico === undefined || body.publico === null ? categoria.publico : body.publico;
  if (!isNonEmptyString(publico, 1, MAX_PUBLICO)) {
    throw errors.validationError('Dados inválidos.', { publico: `1–${MAX_PUBLICO} caracteres.` });
  }
  const paginas = body.paginas === undefined ? 40 : body.paginas;
  if (!isIntInRange(paginas, MIN_PAGINAS, MAX_PAGINAS)) {
    throw errors.validationError('Dados inválidos.', {
      paginas: `Inteiro entre ${MIN_PAGINAS} e ${MAX_PAGINAS}.`,
    });
  }
  let fontes = categoria.fontes;
  if (body.fontes !== undefined) {
    if (!Array.isArray(body.fontes)) {
      throw errors.validationError('Dados inválidos.', { fontes: 'Lista de fontes.' });
    }
    fontes = [...new Set(body.fontes.filter((f) => FONTE_IDS.includes(f)))];
  }
  // Etapas da vida que o autor quer nas memórias (vazio = todas). O filtro é aplicado
  // pelo cliente quando monta o material; fica gravado para o livro não o perder.
  let etapas = [];
  if (body.etapas !== undefined) {
    if (!Array.isArray(body.etapas) || body.etapas.length > 5) {
      throw errors.validationError('Dados inválidos.', { etapas: 'Até 5 etapas.' });
    }
    etapas = [
      ...new Set(
        body.etapas.filter((e) => typeof e === 'string' && e.length > 0 && e.length <= 40),
      ),
    ];
  }

  const id = randomId('bkv');
  const agora = nowIso();
  const total = ctx.db.prepare('SELECT COUNT(*) AS n FROM books WHERE user_id = ?').get(user.id).n;
  if (total >= MAX_LIVROS) {
    throw errors.validationError('Dados inválidos.', {
      livros: `O limite é ${MAX_LIVROS} livros por utilizador.`,
    });
  }

  ctx.db
    .prepare(
      `INSERT INTO books
         (id, user_id, categoria, titulo, publico, paginas, fontes_json, etapas_json, estado,
          privado, ficcao, criado_em, atualizado_em, aprovado_em, briefing_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'rascunho', ?, ?, ?, ?, '', ?)`,
    )
    .run(
      id,
      user.id,
      categoria.id,
      String(body.titulo).trim(),
      String(publico).trim(),
      paginas,
      JSON.stringify(fontes),
      JSON.stringify(etapas),
      categoria.privado ? 1 : 0,
      categoria.ficcao ? 1 : 0,
      agora,
      agora,
      briefing ? JSON.stringify(briefing) : '',
    );

  quotas.registar('livrosIa');
  const row = ctx.db.prepare('SELECT * FROM books WHERE id = ?').get(id);
  return { status: 201, body: { book: publicBook(row, []) } };
}

/** GET /api/v1/books */
export async function listBooks(ctx) {
  const user = requireUser(ctx);
  const rows = ctx.db
    .prepare('SELECT * FROM books WHERE user_id = ? ORDER BY criado_em DESC, rowid DESC LIMIT ?')
    .all(user.id, MAX_LIVROS);
  const chapters = ctx.db.prepare('SELECT * FROM book_chapters WHERE book_id = ?');
  return {
    status: 200,
    body: { books: rows.map((row) => publicBook(row, chapters.all(row.id))) },
  };
}

/** GET /api/v1/books/:id */
export async function getBook(ctx) {
  const user = requireUser(ctx);
  const row = requireBook(ctx, user);
  const chapters = chaptersOf(ctx.db, row.id);
  const privado = Boolean(row.privado);
  return {
    status: 200,
    body: {
      book: publicBook(row, chapters),
      chapters: chapters.map((c) => publicChapter(c, privado)),
    },
  };
}

/** POST /api/v1/books/:id/outline — o Gemini propõe o índice. */
export async function generateOutline(ctx) {
  const user = requireUser(ctx);
  const row = requireBook(ctx, user);
  if (row.estado === 'aprovado') throw errors.bookLocked();
  const existentes = chaptersOf(ctx.db, row.id);
  if (existentes.some((c) => c.texto || c.cifrado || c.palavras > 0)) {
    throw errors.bookLocked('O índice já tem capítulos escritos. Apaga o livro para começar outro.');
  }

  const proposta = await ctx.books.outline({
    categoriaId: row.categoria,
    titulo: row.titulo,
    publico: row.publico,
    paginas: row.paginas,
    fontes: parseFontes(row.fontes_json),
    briefing: parseBriefing(row.briefing_json),
    material: ctx.body?.material,
  });

  const agora = nowIso();
  const inserir = ctx.db.prepare(
    `INSERT INTO book_chapters
       (book_id, numero, titulo, resumo, texto, cifrado, palavras, estado, ficcao, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, '', '', 0, 'vazio', ?, ?, ?)`,
  );
  const privado = Boolean(row.privado);
  const ficcao = Boolean(row.ficcao);
  ctx.db.transaction(() => {
    ctx.db.prepare('DELETE FROM book_chapters WHERE book_id = ?').run(row.id);
    proposta.capitulos.forEach((capitulo, i) => {
      inserir.run(
        row.id,
        i + 1,
        privado ? '' : capitulo.titulo,
        privado ? '' : capitulo.resumo,
        ficcao ? 1 : 0,
        agora,
        agora,
      );
    });
    ctx.db.prepare('UPDATE books SET atualizado_em = ? WHERE id = ?').run(agora, row.id);
  })();

  const atualizado = ctx.db.prepare('SELECT * FROM books WHERE id = ?').get(row.id);
  const chapters = chaptersOf(ctx.db, row.id);
  return {
    status: 200,
    body: {
      book: publicBook(atualizado, chapters),
      chapters: chapters.map((c, i) => ({
        ...publicChapter(c, privado),
        // No livro privado o título só existe aqui: o cliente sela-o no dispositivo (§14.4).
        titulo: proposta.capitulos[i].titulo,
        resumo: proposta.capitulos[i].resumo,
      })),
    },
  };
}

/** POST /api/v1/books/:id/chapters/:n/generate */
export async function generateChapter(ctx) {
  const user = requireUser(ctx);
  const row = requireBook(ctx, user);
  if (row.estado === 'aprovado') throw errors.bookLocked();

  const numero = Number.parseInt(ctx.params.n, 10);
  if (!isIntInRange(numero, 1, MAX_CAPITULOS)) {
    throw errors.validationError('Dados inválidos.', { capitulo: `1–${MAX_CAPITULOS}.` });
  }
  const chapters = chaptersOf(ctx.db, row.id);
  if (!chapters.length) throw errors.bookNoOutline();
  const atual = chapters.find((c) => c.numero === numero);
  if (!atual) throw errors.notFound('Capítulo não encontrado.');

  const anterior = chapters.find((c) => c.numero === numero - 1);
  const pedido = ctx.body || {};
  const material = pedido.material;
  const escrito = await ctx.books.chapter({
    categoriaId: row.categoria,
    briefing: parseBriefing(row.briefing_json),
    livro: { titulo: row.titulo, publico: row.publico },
    capitulo: {
      titulo: atual.titulo || String(pedido.titulo || '').slice(0, MAX_TITULO_CAPITULO),
      resumo: atual.resumo || String(pedido.resumo || '').slice(0, MAX_RESUMO),
    },
    numero,
    total: chapters.length,
    fontes: parseFontes(row.fontes_json),
    etapas: parseEtapas(row.etapas_json),
    material,
    anterior:
      typeof pedido.anterior === 'string'
        ? pedido.anterior
        : anterior?.texto
          ? anterior.texto.slice(-600)
          : '',
  });

  const privado = Boolean(row.privado);
  const agora = nowIso();
  ctx.db
    .prepare(
      `UPDATE book_chapters
          SET texto = ?, palavras = ?, estado = 'gerado', atualizado_em = ?
        WHERE book_id = ? AND numero = ?`,
    )
    .run(privado ? '' : escrito.texto, escrito.palavras, agora, row.id, numero);
  if (row.estado === 'rascunho') {
    ctx.db.prepare("UPDATE books SET estado = 'em_edicao', atualizado_em = ? WHERE id = ?").run(agora, row.id);
  } else {
    ctx.db.prepare('UPDATE books SET atualizado_em = ? WHERE id = ?').run(agora, row.id);
  }

  const updatedBook = ctx.db.prepare('SELECT * FROM books WHERE id = ?').get(row.id);
  const updatedChapter = ctx.db
    .prepare('SELECT * FROM book_chapters WHERE book_id = ? AND numero = ?')
    .get(row.id, numero);
  return {
    status: 200,
    body: {
      book: publicBook(updatedBook, chaptersOf(ctx.db, row.id)),
      chapter: {
        ...publicChapter(updatedChapter, privado),
        titulo: atual.titulo || String(pedido.titulo || '').slice(0, MAX_TITULO_CAPITULO),
        resumo: atual.resumo || String(pedido.resumo || '').slice(0, MAX_RESUMO),
        // O texto gerado volta sempre, mas num livro privado não fica gravado no servidor.
        texto: escrito.texto,
        guardado: !privado,
        truncado: escrito.truncado,
      },
    },
  };
}

/**
 * POST /api/v1/books/:id/chapters/:n/improve — a IA reescreve a partir do que o
 * autor escreve (§14.6). Nada é gravado: quem grava é o PATCH do capítulo.
 */
export async function improveChapter(ctx) {
  const user = requireUser(ctx);
  const row = requireBook(ctx, user);
  if (row.estado === 'aprovado') throw errors.bookLocked();

  const numero = Number.parseInt(ctx.params.n, 10);
  if (!isIntInRange(numero, 1, MAX_CAPITULOS)) {
    throw errors.validationError('Dados inválidos.', { capitulo: `1–${MAX_CAPITULOS}.` });
  }
  const chapters = chaptersOf(ctx.db, row.id);
  if (!chapters.length) throw errors.bookNoOutline();
  const atual = chapters.find((c) => c.numero === numero);
  if (!atual) throw errors.notFound('Capítulo não encontrado.');

  const pedido = ctx.body || {};
  const instrucao = typeof pedido.instrucao === 'string' ? pedido.instrucao.trim() : '';
  const rascunho = typeof pedido.rascunho === 'string' ? pedido.rascunho.trim() : '';
  const limite = limiteDePalavras(ctx);
  const campos = {};
  if (pedido.instrucao !== undefined && typeof pedido.instrucao !== 'string') {
    campos.instrucao = 'Texto simples.';
  } else if (instrucao.length > MAX_INSTRUCAO) {
    campos.instrucao = `Até ${MAX_INSTRUCAO} caracteres.`;
  }
  if (pedido.rascunho !== undefined && typeof pedido.rascunho !== 'string') {
    campos.rascunho = 'Texto simples.';
  } else if (rascunho && contarPalavras(rascunho) > limite) {
    campos.rascunho = `Até ${limite} palavras.`;
  }
  if (Object.keys(campos).length) throw errors.validationError('Dados inválidos.', campos);
  if (!instrucao && !rascunho) {
    throw errors.validationError('Diz o que queres melhorar ou cola o texto a reescrever.', {
      instrucao: 'Escreve o que queres melhorar no capítulo, ou o texto de partida.',
    });
  }

  const privado = Boolean(row.privado);
  // Num livro privado o servidor não tem o texto: a base só pode vir do autor.
  const base = privado ? '' : atual.texto || '';
  if (!rascunho && !base) {
    throw errors.validationError(
      privado
        ? 'Num livro privado o servidor não tem o texto do capítulo. Escreve-o no editor e melhora a partir dele.'
        : 'Escreve ou gera o capítulo antes de o melhorar.',
      { rascunho: 'Falta o texto de partida.' },
    );
  }

  const escrito = await ctx.books.melhorar({
    categoriaId: row.categoria,
    briefing: parseBriefing(row.briefing_json),
    livro: { titulo: row.titulo, publico: row.publico },
    capitulo: {
      titulo: atual.titulo || String(pedido.titulo || '').slice(0, MAX_TITULO_CAPITULO),
      resumo: atual.resumo || String(pedido.resumo || '').slice(0, MAX_RESUMO),
    },
    numero,
    total: chapters.length,
    fontes: parseFontes(row.fontes_json),
    etapas: parseEtapas(row.etapas_json),
    material: pedido.material,
    instrucao,
    rascunho,
    base,
  });

  return {
    status: 200,
    body: {
      // O livro e o capítulo ficam como estavam: o texto melhorado vive no editor do cliente.
      book: publicBook(row, chapters),
      chapter: {
        ...publicChapter(atual, privado),
        titulo: atual.titulo || String(pedido.titulo || '').slice(0, MAX_TITULO_CAPITULO),
        resumo: atual.resumo || String(pedido.resumo || '').slice(0, MAX_RESUMO),
        texto: escrito.texto,
        palavras: escrito.palavras,
        guardado: false,
        truncado: escrito.truncado,
      },
      usado: { rascunho: Boolean(rascunho), instrucao: Boolean(instrucao) },
    },
  };
}

/** PATCH /api/v1/books/:id/chapters/:n — a edição do utilizador é a final. */export async function patchChapter(ctx) {
  const user = requireUser(ctx);
  const row = requireBook(ctx, user);
  if (row.estado === 'aprovado') throw errors.bookLocked();

  const numero = Number.parseInt(ctx.params.n, 10);
  const atual = ctx.db
    .prepare('SELECT * FROM book_chapters WHERE book_id = ? AND numero = ?')
    .get(row.id, numero);
  if (!atual) throw errors.notFound('Capítulo não encontrado.');

  const body = ctx.body || {};
  const privado = Boolean(row.privado);
  const campos = {};
  const valores = {};

  if (body.estado !== undefined) {
    if (!['revisto', 'aprovado'].includes(body.estado)) {
      campos.estado = 'revisto ou aprovado.';
    }
    // O estado só faz sentido com conteúdo: o que já está gravado ou o que vem neste pedido.
    if (!atual.texto && !atual.cifrado && body.texto === undefined && body.cifrado === undefined) {
      campos.estado = 'Escreve o capítulo antes de o marcares.';
    }
    valores.estado = body.estado;
  }

  if (privado) {
    if (body.titulo !== undefined || body.texto !== undefined) {
      campos.cifrado = 'Num livro privado o texto vai cifrado no campo cifrado.';
    }
    if (body.cifrado !== undefined) {
      valores.cifrado = validarCifra(body.cifrado);
      valores.estado = valores.estado || 'revisto';
      if (body.palavras !== undefined) {
        if (!isIntInRange(body.palavras, 0, limiteDePalavras(ctx))) {
          campos.palavras = 'Contagem de palavras inválida.';
        }
        valores.palavras = body.palavras;
      }
    }
  } else {
    if (body.cifrado !== undefined) campos.cifrado = 'Este livro não é privado.';
    if (body.titulo !== undefined) {
      if (!isNonEmptyString(body.titulo, 1, MAX_TITULO_CAPITULO)) {
        campos.titulo = `1–${MAX_TITULO_CAPITULO} caracteres.`;
      }
      valores.titulo = String(body.titulo).trim();
    }
    if (body.texto !== undefined) {
      if (typeof body.texto !== 'string' || !body.texto.trim()) {
        campos.texto = 'Texto não vazio.';
      } else if (contarPalavras(body.texto) > limiteDePalavras(ctx)) {
        campos.texto = `Até ${limiteDePalavras(ctx)} palavras por capítulo.`;
      }
      valores.texto = String(body.texto).trim();
      valores.palavras = contarPalavras(body.texto);
      valores.estado = valores.estado || 'revisto';
    }
  }

  if (Object.keys(campos).length) throw errors.validationError('Dados inválidos.', campos);

  const agora = nowIso();
  ctx.db
    .prepare(
      `UPDATE book_chapters
          SET titulo = ?, resumo = ?, texto = ?, cifrado = ?, palavras = ?, estado = ?, atualizado_em = ?
        WHERE book_id = ? AND numero = ?`,
    )
    .run(
      valores.titulo ?? atual.titulo,
      atual.resumo,
      valores.texto ?? atual.texto,
      valores.cifrado ?? atual.cifrado,
      valores.palavras ?? atual.palavras,
      valores.estado ?? atual.estado,
      agora,
      row.id,
      numero,
    );
  ctx.db.prepare('UPDATE books SET atualizado_em = ? WHERE id = ?').run(agora, row.id);

  const updated = ctx.db
    .prepare('SELECT * FROM book_chapters WHERE book_id = ? AND numero = ?')
    .get(row.id, numero);
  const updatedBook = ctx.db.prepare('SELECT * FROM books WHERE id = ?').get(row.id);
  return {
    status: 200,
    body: {
      book: publicBook(updatedBook, chaptersOf(ctx.db, row.id)),
      chapter: publicChapter(updated, privado),
    },
  };
}

/** PATCH /api/v1/books/:id — título, público e o estado do livro. */
export async function patchBook(ctx) {
  const user = requireUser(ctx);
  const row = requireBook(ctx, user);
  const body = ctx.body || {};
  const campos = {};
  const valores = {};

  if (row.estado === 'aprovado' && (body.estado !== undefined || body.titulo !== undefined || body.publico !== undefined)) {
    throw errors.bookLocked();
  }
  if (body.titulo !== undefined) {
    if (!isNonEmptyString(body.titulo, 1, MAX_TITULO)) campos.titulo = `1–${MAX_TITULO} caracteres.`;
    valores.titulo = String(body.titulo).trim();
  }
  if (body.publico !== undefined) {
    if (!isNonEmptyString(body.publico, 1, MAX_PUBLICO)) campos.publico = `1–${MAX_PUBLICO} caracteres.`;
    valores.publico = String(body.publico).trim();
  }
  if (body.estado !== undefined) {
    if (!['em_edicao', 'aprovado'].includes(body.estado)) {
      campos.estado = 'em_edicao ou aprovado.';
    } else if (body.estado === 'aprovado') {
      const chapters = chaptersOf(ctx.db, row.id);
      const pendentes = chapters.filter((c) => !c.texto && !c.cifrado).map((c) => c.numero);
      if (!chapters.length) {
        throw errors.bookNoOutline();
      }
      if (pendentes.length) {
        throw errors.bookIncomplete(pendentes, 'Ainda há capítulos por escrever.');
      }
    }
    valores.estado = body.estado;
  }
  if (Object.keys(campos).length) throw errors.validationError('Dados inválidos.', campos);

  const agora = nowIso();
  const aprovadoEm = valores.estado === 'aprovado' ? agora : row.aprovado_em;
  ctx.db
    .prepare(
      'UPDATE books SET titulo = ?, publico = ?, estado = ?, aprovado_em = ?, atualizado_em = ? WHERE id = ?',
    )
    .run(
      valores.titulo ?? row.titulo,
      valores.publico ?? row.publico,
      valores.estado ?? row.estado,
      aprovadoEm,
      agora,
      row.id,
    );
  const updated = ctx.db.prepare('SELECT * FROM books WHERE id = ?').get(row.id);
  return {
    status: 200,
    body: { book: publicBook(updated, chaptersOf(ctx.db, row.id)) },
  };
}

/** DELETE /api/v1/books/:id */
export async function deleteBook(ctx) {
  const user = requireUser(ctx);
  const result = ctx.db.transaction(() => {
    const row = ownedBook(ctx.db, user.id, ctx.params.id);
    if (!row) return 0;
    ctx.db.prepare('DELETE FROM book_chapters WHERE book_id = ?').run(row.id);
    return ctx.db.prepare('DELETE FROM books WHERE id = ?').run(row.id).changes;
  })();
  if (!result) throw errors.notFound('Livro não encontrado.');
  return { status: 204 };
}


/**
 * POST /api/v1/books/import (§25.3) — um livro já escrito entra na biblioteca.
 *
 * Corpo `{ titulo, texto, publico? }`: o texto vem do cliente (lido de um ficheiro pelo
 * §24 ou colado à mão). O servidor divide-o em capítulos pelas marcas do próprio texto
 * e guarda o livro como aprovado — não escreve nem reescreve nada.
 */
export async function importBook(ctx) {
  const user = requireUser(ctx);
  const body = ctx.body || {};
  if (!isNonEmptyString(body.titulo, 1, MAX_TITULO)) {
    throw errors.validationError('Dados inválidos.', { titulo: `1–${MAX_TITULO} caracteres.` });
  }
  const textoLivro = String(body.texto == null ? '' : body.texto);
  if (textoLivro.trim().length < 200) {
    throw errors.validationError('Este livro é curto demais para entrar na biblioteca.', {
      texto: 'São precisos pelo menos 200 caracteres.',
    });
  }
  if (textoLivro.length > ctx.config.bookImportMaxChars) {
    throw errors.validationError('Este livro é grande demais para um ficheiro só.', {
      texto: `O limite é ${ctx.config.bookImportMaxChars} caracteres. Divide-o em partes.`,
    });
  }
  const total = ctx.db.prepare('SELECT COUNT(*) AS n FROM books WHERE user_id = ?').get(user.id).n;
  if (total >= MAX_LIVROS) {
    throw errors.validationError('Dados inválidos.', {
      livros: `O limite é ${MAX_LIVROS} livros por utilizador.`,
    });
  }
  const capitulos = dividirEmCapitulos(textoLivro, { maxCapitulos: MAX_CAPITULOS });
  if (!capitulos.length) {
    throw errors.validationError('Não encontrei texto que se possa ler neste livro.', {
      texto: 'Se for um PDF só com imagens, transcreve-o primeiro em Importar.',
    });
  }

  const id = randomId('bkv');
  const agora = nowIso();
  ctx.db
    .prepare(
      `INSERT INTO books
         (id, user_id, categoria, titulo, publico, paginas, fontes_json, etapas_json, estado,
          privado, ficcao, criado_em, atualizado_em, aprovado_em, briefing_json)
       VALUES (?, ?, 'importado', ?, ?, ?, '[]', '[]', 'aprovado', 0, 0, ?, ?, ?, ?)`,
    )
    .run(
      id,
      user.id,
      String(body.titulo).trim(),
      String(body.publico || 'Biblioteca pessoal').trim().slice(0, MAX_PUBLICO),
      Math.max(MIN_PAGINAS, Math.ceil(capitulos.reduce((n, c) => n + c.palavras, 0) / 250)),
      agora,
      agora,
      agora,
      '',
    );
  const inserir = ctx.db.prepare(
    `INSERT INTO book_chapters
       (book_id, numero, titulo, resumo, texto, cifrado, palavras, estado, ficcao, criado_em, atualizado_em)
     VALUES (?, ?, ?, '', ?, '', ?, 'revisto', 0, ?, ?)`,
  );
  capitulos.forEach((capitulo, indice) => {
    inserir.run(id, indice + 1, capitulo.titulo, capitulo.texto, capitulo.palavras, agora, agora);
  });

  const row = ctx.db.prepare('SELECT * FROM books WHERE id = ?').get(id);
  return { status: 201, body: { book: publicBook(row, chaptersOf(ctx.db, id)) } };
}
