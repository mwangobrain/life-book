import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, registerUser } from './helpers.js';

const SECTIONS = [
  {
    id: 'familia',
    title: 'Família',
    blocks: [{ type: 'paragraph', text: 'Memórias da família.' }],
  },
  {
    id: 'valores',
    title: 'Valores',
    blocks: [{ type: 'paragraph', text: 'O que importa.' }],
  },
];

function futureIso(days = 7) {
  return new Date(Date.now() + days * 86400000).toISOString();
}

test('Livro Web: criar partilha, abrir com credenciais e ler só conteúdo publicado', async () => {
  const srv = await startTestServer();
  try {
    const user = await registerUser(srv);
    const created = await srv.request('POST', '/book/shares', {
      token: user.accessToken,
      body: {
        label: 'Tio João',
        title: 'O Livro Vivo de Ana',
        expiresAt: futureIso(7),
        sections: SECTIONS,
      },
    });
    assert.equal(created.status, 201);
    const share = created.body.share;
    assert.equal(share.username.startsWith('leitor-'), true);
    assert.equal(typeof share.password, 'string');
    assert.ok(share.password.length >= 16);
    assert.deepEqual(share.sections, ['familia', 'valores']);
    assert.ok(share.url.endsWith(`/book/${share.id}`));

    // a BD guarda a palavra-passe só em hash
    const row = srv.db.prepare('SELECT password_hash FROM book_shares WHERE id = ?').get(share.id);
    assert.match(row.password_hash, /^\$argon2id\$/);
    assert.ok(!row.password_hash.includes(share.password));

    // listagem não devolve a palavra-passe
    const list = await srv.request('GET', '/book/shares', { token: user.accessToken });
    assert.equal(list.status, 200);
    assert.equal(list.body.shares.length, 1);
    assert.equal(list.body.shares[0].password, undefined);

    // credenciais erradas
    const wrong = await srv.request('POST', `/book/public/${share.id}/unlock`, {
      body: { username: share.username, password: 'errada-123456' },
    });
    assert.equal(wrong.status, 401);
    assert.equal(wrong.body.error.code, 'invalid_credentials');

    // credenciais certas → token de leitura
    const unlock = await srv.request('POST', `/book/public/${share.id}/unlock`, {
      body: { username: share.username, password: share.password },
    });
    assert.equal(unlock.status, 200);
    assert.equal(unlock.body.tokenType, 'Bearer');
    assert.ok(unlock.body.expiresIn <= 1800 && unlock.body.expiresIn > 0);

    const content = await srv.request('GET', `/book/public/${share.id}/content`, {
      token: unlock.body.token,
    });
    assert.equal(content.status, 200);
    assert.equal(content.body.book.title, 'O Livro Vivo de Ana');
    assert.equal(content.body.book.readOnly, true);
    assert.deepEqual(content.body.book.sections, SECTIONS);
    assert.equal(content.headers.get('cache-control'), 'no-store');
    assert.equal(content.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.equal(content.headers.get('x-content-type-options'), 'nosniff');

    // token de leitura não serve noutra partilha nem como token de conta
    const other = await srv.request('GET', '/auth/me', { token: unlock.body.token });
    assert.equal(other.status, 401);

    // conteúdo exige token
    const noToken = await srv.request('GET', `/book/public/${share.id}/content`);
    assert.equal(noToken.status, 401);
  } finally {
    await srv.stop();
  }
});

test('Livro Web: revogação imediata, expiração e limite de aberturas', async () => {
  const srv = await startTestServer();
  try {
    const user = await registerUser(srv);
    const created = await srv.request('POST', '/book/shares', {
      token: user.accessToken,
      body: {
        label: 'Leitor',
        title: 'Livro',
        expiresAt: futureIso(1),
        sections: SECTIONS,
        password: 'passe-partilha-123',
        maxUnlocks: 1,
      },
    });
    const share = created.body.share;
    assert.equal(share.maxUnlocks, 1);

    const unlock1 = await srv.request('POST', `/book/public/${share.id}/unlock`, {
      body: { username: share.username, password: 'passe-partilha-123' },
    });
    assert.equal(unlock1.status, 200);

    // limite de aberturas atingido
    const unlock2 = await srv.request('POST', `/book/public/${share.id}/unlock`, {
      body: { username: share.username, password: 'passe-partilha-123' },
    });
    assert.equal(unlock2.status, 410);
    assert.equal(unlock2.body.error.code, 'share_expired');

    // revogar invalida token já emitido
    const revoke = await srv.request('DELETE', `/book/shares/${share.id}`, { token: user.accessToken });
    assert.equal(revoke.status, 204);
    const contentAfter = await srv.request('GET', `/book/public/${share.id}/content`, {
      token: unlock1.body.token,
    });
    assert.equal(contentAfter.status, 410);
    assert.equal(contentAfter.body.error.code, 'share_expired');

    const unlockAfter = await srv.request('POST', `/book/public/${share.id}/unlock`, {
      body: { username: share.username, password: 'passe-partilha-123' },
    });
    assert.equal(unlockAfter.status, 410);

    // partilha inexistente → 404
    const missing = await srv.request('POST', '/book/public/sh_inexistente/unlock', {
      body: { username: 'leitor-0000', password: 'xxxxxxxx' },
    });
    assert.equal(missing.status, 404);
  } finally {
    await srv.stop();
  }
});

test('Livro Web: página do leitor (HTML) com CSP, noindex e sem conteúdo embutido', async () => {
  const srv = await startTestServer();
  try {
    const user = await registerUser(srv);
    const created = await srv.request('POST', '/book/shares', {
      token: user.accessToken,
      body: {
        label: 'Leitor',
        title: 'Livro Segredo',
        expiresAt: futureIso(2),
        sections: [{ id: 's1', title: 'Secreto', blocks: [{ type: 'paragraph', text: 'TEXTO-PRIVADO-XYZ' }] }],
      },
    });
    const share = created.body.share;

    const res = await srv.request('GET', `/book/${share.id}`, { raw: true, baseUrl: srv.origin });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/html/);
    assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
    assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const html = await res.text();
    // o conteúdo só chega após unlock autenticado; a página não embute o texto do livro
    assert.ok(!html.includes('TEXTO-PRIVADO-XYZ'));
    assert.ok(html.includes('unlock-form'));
    assert.ok(html.includes('user-select'));
  } finally {
    await srv.stop();
  }
});

test('Livro Web: validação de partilha (secções, expiração) e só o proprietário gere', async () => {
  const srv = await startTestServer();
  try {
    const owner = await registerUser(srv, 'owner@exemplo.ao');
    const other = await registerUser(srv, 'other@exemplo.ao');

    const bad = await srv.request('POST', '/book/shares', {
      token: owner.accessToken,
      body: { label: 'x', title: 'y', expiresAt: futureIso(1), sections: [] },
    });
    assert.equal(bad.status, 422);

    const tooFar = await srv.request('POST', '/book/shares', {
      token: owner.accessToken,
      body: { label: 'x', title: 'y', expiresAt: futureIso(400), sections: SECTIONS },
    });
    assert.equal(tooFar.status, 422);

    const ok = await srv.request('POST', '/book/shares', {
      token: owner.accessToken,
      body: { label: 'x', title: 'y', expiresAt: futureIso(1), sections: SECTIONS },
    });
    assert.equal(ok.status, 201);
    const id = ok.body.share.id;

    const patchOther = await srv.request('PATCH', `/book/shares/${id}`, {
      token: other.accessToken,
      body: { label: 'roubado' },
    });
    assert.equal(patchOther.status, 404);

    const delOther = await srv.request('DELETE', `/book/shares/${id}`, { token: other.accessToken });
    assert.equal(delOther.status, 404);
  } finally {
    await srv.stop();
  }
});
