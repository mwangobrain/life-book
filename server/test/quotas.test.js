// Quotas por funcionalidade (§15.9): cada pacote abre o que pode e fecha o resto.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, registerUser } from './helpers.js';
import {
  registarUso,
  planoDoUtilizador,
  periodoDe,
  usoDoMes,
} from '../src/comercial/quotas.js';

/** Dá a licença de um plano ao utilizador, como a aprovação faz. */
function darPlano(srv, user, planoId, { ciclo = 'anual' } = {}) {
  const id = `lic_${planoId}_${Math.random().toString(36).slice(2, 8)}`;
  const agora = new Date();
  const expira = new Date(agora.getTime() + (ciclo === 'mensal' ? 30 : 365) * 86400000);
  srv.db
    .prepare(
      `INSERT INTO licenses (id, key_prefix, plan, status, max_devices, expires_at, customer_name,
        customer_email, created_at, updated_at, user_id, package_id, ciclo)
       VALUES (?, 'LV2.teste', 'annual', 'active', 3, ?, 'Ana', 'ana@exemplo.ao', ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      expira.toISOString(),
      agora.toISOString(),
      agora.toISOString(),
      user.user.id,
      planoId,
      ciclo,
    );
  srv.db.prepare('UPDATE users SET license_id = ? WHERE id = ?').run(id, user.user.id);
  return id;
}

const fakeBooks = () => ({
  gerarIndice: async () => ({ capitulos: [{ numero: 1, titulo: 'Um', resumo: '' }] }),
  gerarCapitulo: async () => ({ texto: 'Era uma vez.' }),
});

test('Quotas: o plano Essencial não inclui Vida Digital e diz porquê', async () => {
  const srv = await startTestServer({ booksProviders: fakeBooks() });
  try {
    const user = await registerUser(srv);
    darPlano(srv, user, 'pkg_essencial');
    const res = await srv.request('POST', '/vida/search', {
      token: user.accessToken,
      body: { fullName: 'Ana Maria' },
    });
    assert.equal(res.status, 402);
    assert.equal(res.body.error.code, 'plan_limit');
    assert.match(res.body.error.message, /Essencial/);
  } finally {
    await srv.stop();
  }
});

test('Quotas: a Família deixa fazer uma pesquisa e trava à segunda', async () => {
  const srv = await startTestServer({ vidaProviders: { pesquisar: async () => ({}) } });
  try {
    const user = await registerUser(srv);
    darPlano(srv, user, 'pkg_familia');
    // Sem chaves do fornecedor a rota responde 503 — mas a quota é conferida antes,
    // por isso enchemos o contador à mão para ver o travão.
    for (let i = 0; i < 10; i += 1) registarUso(srv.db, user.user.id, 'pesquisasVida');
    const res = await srv.request('POST', '/vida/search', {
      token: user.accessToken,
      body: { fullName: 'Ana Maria' },
    });
    assert.equal(res.status, 402);
    assert.equal(res.body.error.details.funcionalidade, 'pesquisasVida');
    assert.equal(res.body.error.details.limite, 10);
  } finally {
    await srv.stop();
  }
});

test('Quotas: o livro com IA conta por livro, um por mês na Família', async () => {
  const srv = await startTestServer({ booksProviders: fakeBooks() });
  try {
    const user = await registerUser(srv);
    darPlano(srv, user, 'pkg_familia');
    const primeiro = await srv.request('POST', '/books', {
      token: user.accessToken,
      body: { categoria: 'memorias-netos', titulo: 'A minha vida' },
    });
    assert.equal(primeiro.status, 201, JSON.stringify(primeiro.body));
    const segundo = await srv.request('POST', '/books', {
      token: user.accessToken,
      body: { categoria: 'memorias-netos', titulo: 'Outro livro' },
    });
    assert.equal(segundo.status, 402);
    assert.equal(segundo.body.error.details.funcionalidade, 'livrosIa');
    assert.equal(segundo.body.error.details.limite, 1);
  } finally {
    await srv.stop();
  }
});

test('Quotas: no Essencial a ilustração e os livros com IA não existem', async () => {
  const srv = await startTestServer({ booksProviders: fakeBooks() });
  try {
    const user = await registerUser(srv);
    darPlano(srv, user, 'pkg_essencial');
    const ilustrar = await srv.request('POST', '/illustrate', {
      token: user.accessToken,
      body: { texto: 'A tarde inteira no quintal, com o balde a bater na pedra.' },
    });
    assert.equal(ilustrar.status, 402);
    assert.match(ilustrar.body.error.message, /não inclui/);

    const livro = await srv.request('POST', '/books', {
      token: user.accessToken,
      body: { categoria: 'memorias-netos', titulo: 'A minha vida' },
    });
    assert.equal(livro.status, 402);
  } finally {
    await srv.stop();
  }
});

test('Quotas: a conversa conta mensagens e o Arquivo deixa muito mais', async () => {
  const srv = await startTestServer({
    conversaProviders: { responder: async () => 'Estou aqui.' },
  });
  try {
    const user = await registerUser(srv);
    darPlano(srv, user, 'pkg_essencial');
    const pedido = {
      mensagens: [{ papel: 'utilizador', texto: 'Hoje foi um dia estranho.' }],
    };
    const primeira = await srv.request('POST', '/conversa', {
      token: user.accessToken,
      body: pedido,
    });
    assert.equal(primeira.status, 200, JSON.stringify(primeira.body));

    for (let i = 1; i < 30; i += 1) registarUso(srv.db, user.user.id, 'conversaMensagens');
    const travada = await srv.request('POST', '/conversa', {
      token: user.accessToken,
      body: pedido,
    });
    assert.equal(travada.status, 402);
    assert.equal(travada.body.error.details.limite, 30);
  } finally {
    await srv.stop();
  }
});

test('Quotas: os links ativos contam para o pacote', async () => {
  const srv = await startTestServer();
  try {
    const user = await registerUser(srv);
    darPlano(srv, user, 'pkg_essencial');
    for (let i = 0; i < 3; i += 1) {
      const res = await srv.request('POST', '/collab/links', {
        token: user.accessToken,
        body: { ownerName: 'Miguel' },
      });
      assert.equal(res.status, 201);
    }
    const quarto = await srv.request('POST', '/collab/links', {
      token: user.accessToken,
      body: { ownerName: 'Miguel' },
    });
    assert.equal(quarto.status, 402);
    assert.equal(quarto.body.error.details.funcionalidade, 'linksColaboracao');
  } finally {
    await srv.stop();
  }
});

test('Quotas: sem licença nada é limitado (contas antigas e administrador)', async () => {
  const srv = await startTestServer({ booksProviders: fakeBooks() });
  try {
    const user = await registerUser(srv);
    assert.equal(planoDoUtilizador(srv.db, user.user.id), null);
    const livro = await srv.request('POST', '/books', {
      token: user.accessToken,
      body: { categoria: 'memorias-netos', titulo: 'A minha vida' },
    });
    assert.equal(livro.status, 201);
  } finally {
    await srv.stop();
  }
});

test('Quotas: o contador é do mês e não se confunde com o mês seguinte', async () => {
  const srv = await startTestServer({ booksProviders: fakeBooks() });
  try {
    const user = await registerUser(srv);
    const marco = new Date('2026-12-15T10:00:00.000Z');
    registarUso(srv.db, user.user.id, 'pesquisasVida', marco);
    registarUso(srv.db, user.user.id, 'pesquisasVida', marco);
    assert.equal(periodoDe(marco), '2026-12');
    assert.equal(usoDoMes(srv.db, user.user.id, 'pesquisasVida', marco), 2);
    const janeiro = new Date('2027-01-02T10:00:00.000Z');
    assert.equal(usoDoMes(srv.db, user.user.id, 'pesquisasVida', janeiro), 0);
  } finally {
    await srv.stop();
  }
});
