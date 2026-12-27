import { generateKeyPairSync, sign } from 'node:crypto';

/** Servidor em memória com as rotas de auth, sync, licença e partilhas do contrato v1. */

const now = () => new Date().toISOString();

export function createFakeServer({ url = 'https://api.exemplo.ao/book/' } = {}) {
  const users = new Map();
  const access = new Map();
  const refresh = new Map();
  const shares = [];
  let counter = 0;
  const server = { down: false, puts: [], beforePut: null, users, shares, access };
  server.livro = {
    id: 'bkv_e2e',
    categoria: 'memorias-netos',
    categoriaNome: 'Memórias para os netos',
    titulo: 'Para os netos',
    publico: 'Netos',
    paginas: 20,
    fontes: ['memorias'],
    etapas: [],
    estado: 'aprovado',
    privado: false,
    ficcao: false,
    criadoEm: '2026-12-24T22:00:00.000Z',
    atualizadoEm: '2026-12-24T22:00:00.000Z',
    aprovadoEm: '2026-12-24T23:00:00.000Z',
    capitulos: { total: 1, escritos: 1, palavras: 11 },
  };
  server.capitulos = [
    {
      numero: 1,
      titulo: 'A casa do quintal',
      resumo: '',
      texto: 'Era uma casa de adobe, com um poço ao fundo e a mãe à porta.',
      palavras: 11,
      estado: 'revisto',
      ficcao: false,
      temTexto: true,
      atualizadoEm: '2026-12-24T22:00:00.000Z',
    },
  ];

  const keys = generateKeyPairSync('ed25519');
  const licences = new Map();
  server.licences = licences;
  server.publicKey = Buffer.from(keys.publicKey.export({ format: 'jwk' }).x, 'base64url').toString(
    'base64',
  );
  server.issueLicence = (extra = {}) => {
    const id = `lic_${licences.size + 1}`;
    const data = {
      v: 1,
      id,
      plan: 'lifetime',
      iat: 1797924000,
      exp: null,
      maxDevices: 2,
      ...extra,
    };
    const signed = `LV2.${Buffer.from(JSON.stringify(data)).toString('base64url')}`;
    const code = `${signed}.${sign(null, Buffer.from(signed), keys.privateKey).toString('base64url')}`;
    licences.set(code, { revoked: false });
    return code;
  };

  const fail = (status, code, details) => ({
    status,
    body: { error: { code, message: `erro ${code}`, details } },
  });
  const issue = (user) => {
    counter += 1;
    const tokens = { accessToken: `at${counter}`, refreshToken: `rt${counter}` };
    access.set(tokens.accessToken, user);
    refresh.set(tokens.refreshToken, { user, used: false });
    return { ...tokens, expiresIn: 900, refreshExpiresAt: now() };
  };
  server.expireAccess = () => access.clear();

  server.handle = async (method, path, headers, body) => {
    const user = access.get((headers.authorization || '').replace('Bearer ', ''));
    const route = `${method} ${path.replace('/api/v1', '')}`;
    if (route === 'POST /auth/register') {
      if (users.has(body.email)) return fail(409, 'email_taken');
      const created = { email: body.email, password: body.password, snapshot: null };
      users.set(body.email, created);
      return { status: 201, body: { user: { email: body.email }, ...issue(created) } };
    }
    if (route === 'POST /auth/login') {
      const found = users.get(body.email);
      if (!found || found.password !== body.password) return fail(401, 'invalid_credentials');
      return { status: 200, body: { user: { email: body.email }, ...issue(found) } };
    }
    if (route === 'POST /auth/refresh') {
      const entry = refresh.get(body.refreshToken);
      if (!entry || entry.used) return fail(401, 'unauthorized');
      entry.used = true;
      return { status: 200, body: issue(entry.user) };
    }
    if (route === 'GET /license/public-key') {
      return { status: 200, body: { algorithm: 'Ed25519', publicKey: server.publicKey } };
    }
    if (route === 'POST /license/verify') {
      const licence = licences.get(body.licenseCode);
      if (licence && licence.revoked) return fail(403, 'license_revoked');
      return licence
        ? { status: 200, body: { valid: true, license: { plan: 'lifetime', expiresAt: null } } }
        : fail(404, 'license_invalid');
    }
    // Livros (§14) — o mínimo para a biblioteca abrir um livro e exportá-lo (§22).
    if (route === 'GET /books/categories') {
      return {
        status: 200,
        body: {
          categories: [
            {
              id: 'memorias-netos',
              nome: 'Memórias para os netos',
              descricao: 'A vida contada a crianças.',
              publico: 'Netos',
              estrutura: [{ titulo: 'A casa onde cresci', proposito: 'O lugar da infância.' }],
              fontes: [{ id: 'memorias', nome: 'Memórias' }],
              privado: false,
              ficcao: false,
            },
          ],
        },
      };
    }
    if (!user) return fail(401, 'unauthorized');
    const snap = user.snapshot;
    if (route === 'POST /auth/logout') return { status: 204 };
    if (route === 'GET /sync/meta') {
      return {
        status: 200,
        body: { meta: snap && { version: snap.version, updatedAt: snap.updatedAt, size: 1 } },
      };
    }
    if (route === 'GET /sync/snapshot') return { status: 200, body: { snapshot: snap } };
    if (route === 'PUT /sync/snapshot') {
      if (server.beforePut) {
        const hook = server.beforePut;
        server.beforePut = null;
        await hook();
      }
      const current = user.snapshot ? user.snapshot.version : 0;
      if ((body.baseVersion || 0) !== current) {
        return fail(409, 'version_conflict', { currentVersion: current });
      }
      const { baseVersion, ...rest } = body; // eslint-disable-line no-unused-vars
      user.snapshot = { ...rest, version: current + 1, updatedAt: now() };
      server.puts.push(body);
      return { status: 200, body: { version: current + 1, updatedAt: now(), size: 1 } };
    }
    if (route === 'POST /book/shares') {
      const id = `sh_${shares.length + 1}`;
      const share = {
        id,
        label: body.label,
        title: body.title,
        sections: body.sections.map((s) => s.id),
        content: body.sections,
        username: 'leitor-a1b2',
        url: url + id,
        expiresAt: body.expiresAt,
        unlockCount: 0,
        revokedAt: null,
      };
      shares.push(share);
      return { status: 201, body: { share: { ...share, password: 'Xy7k-segredo' } } };
    }
    if (route === 'GET /books')
      return { status: 200, body: { books: server.books || [server.livro] } };
    if (route === 'POST /books') {
      const nome = body.categoria === 'personalizado' ? 'Livro do zero' : 'Memórias para os netos';
      const criado = {
        ...server.livro,
        id: 'bkv_novo',
        categoria: body.categoria,
        categoriaNome: nome,
        titulo: body.titulo,
        estado: 'rascunho',
        capitulos: { total: 1, escritos: 0, palavras: 0 },
      };
      server.novoLivro = criado;
      return { status: 201, body: { book: criado } };
    }
    if (route.endsWith('/outline') && route.startsWith('POST /books/')) {
      const livro = { ...(server.novoLivro || server.livro), estado: 'em_edicao' };
      server.novoLivro = livro;
      return {
        status: 200,
        body: {
          book: livro,
          chapters: [{ ...server.capitulos[0], titulo: 'Tudo começa em Luanda' }],
        },
      };
    }
    if (route === 'POST /books/import') {
      const importado = {
        ...server.livro,
        id: 'bkv_importado',
        categoria: 'importado',
        categoriaNome: 'Livro trazido',
        titulo: body.titulo,
        estado: 'aprovado',
        capitulos: { total: 2, escritos: 2, palavras: 200 },
      };
      server.books = [importado, ...(server.books || []).filter((b) => b.id !== importado.id)];
      return {
        status: 201,
        body: {
          book: importado,
          chapters: [
            { ...server.capitulos[0], titulo: 'Capítulo 1' },
            { ...server.capitulos[0], numero: 2, titulo: 'Capítulo 2' },
          ],
        },
      };
    }
    if (route.startsWith('GET /books/')) {
      return {
        status: 200,
        body: { book: server.livro, chapters: server.capitulos },
      };
    }
    if (route === 'POST /import/structure') {
      return {
        status: 200,
        body: {
          memorias: [
            {
              titulo: 'A casa de adobe',
              etapa: 'infantil',
              narrativa: 'Era uma casa de adobe com um poço ao fundo e a mãe à porta.',
              ano: '1958',
              mes: '',
              dia: '',
              pessoas: 'Mãe',
              lugar: 'Chaves',
              bens: '',
              emocoes: ['saudade'],
              nota: 'Falta o mês.',
            },
          ],
          truncado: false,
        },
      };
    }
    if (route === 'POST /import/extract') {
      return {
        status: 200,
        body: { texto: 'Texto lido do documento. '.repeat(20), caracteres: 500 },
      };
    }
    if (route === 'POST /import/transcribe') {
      return {
        status: 200,
        body: { texto: 'A minha mãe chamava-se Amélia e cantava a cozinhar.' },
      };
    }
    if (route === 'POST /follow-ups') {
      return {
        status: 200,
        body: { perguntas: ['Quem estava contigo?', 'O que se ouvia?', 'O que ficou por dizer?'] },
      };
    }
    if (route === 'GET /digest') {
      return {
        status: 200,
        body: {
          digest: server.digest || {
            enabled: false,
            email: user.email,
            lastSentAt: '',
            nextAt: '2026-12-28T09:00:00.000Z',
            enviados: 0,
          },
        },
      };
    }
    if (route === 'PUT /digest') {
      server.digest = {
        ...(server.digest || { lastSentAt: '', nextAt: '2026-12-28T09:00:00.000Z', enviados: 0 }),
        email: body.email || user.email,
        enabled: Boolean(body.enabled),
      };
      return { status: 200, body: { digest: server.digest } };
    }
    if (route === 'GET /book/shares') return { status: 200, body: { shares } };
    if (route.startsWith('DELETE /book/shares/')) {
      shares.find((s) => route.endsWith(s.id)).revokedAt = now();
      return { status: 204 };
    }
    return fail(404, 'not_found');
  };

  /** Substituto de fetch. */
  server.fetch = async (url_, { method = 'GET', headers = {}, body } = {}) => {
    if (server.down) throw new TypeError('Failed to fetch');
    const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
    const result = await server.handle(
      method,
      new URL(url_).pathname,
      lower,
      body && JSON.parse(body),
    );
    return new Response(result.status === 204 ? null : JSON.stringify(result.body), {
      status: result.status,
    });
  };
  return server;
}
