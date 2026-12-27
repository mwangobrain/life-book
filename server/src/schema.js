// Esquema SQL idempotente — executado em cada arranque/migração.
// Princípio: a BD só guarda ciphertext do sync e metadados; nunca conteúdo em claro de sync.
export function applySchema(db, { defaultPackages = true } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      display_name TEXT,
      role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS refresh_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      family_id TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      revoked_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_refresh_user ON refresh_tokens(user_id);
    CREATE INDEX IF NOT EXISTS idx_refresh_family ON refresh_tokens(family_id);

    CREATE TABLE IF NOT EXISTS sync_snapshots (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      version INTEGER NOT NULL,
      updated_at TEXT NOT NULL,
      alg TEXT NOT NULL,
      kdf_algorithm TEXT NOT NULL,
      kdf_iterations INTEGER NOT NULL,
      kdf_salt TEXT NOT NULL,
      iv TEXT NOT NULL,
      ciphertext TEXT NOT NULL,
      device_id TEXT,
      size INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS licenses (
      id TEXT PRIMARY KEY,
      key_prefix TEXT NOT NULL,
      plan TEXT NOT NULL CHECK (plan IN ('lifetime', 'annual', 'trial')),
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
      max_devices INTEGER NOT NULL DEFAULT 2,
      expires_at TEXT,
      customer_name TEXT,
      customer_email TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS license_activations (
      id TEXT PRIMARY KEY,
      license_id TEXT NOT NULL REFERENCES licenses(id) ON DELETE CASCADE,
      device_id TEXT NOT NULL,
      device_name TEXT,
      activated_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      UNIQUE (license_id, device_id)
    );
    CREATE INDEX IF NOT EXISTS idx_activations_license ON license_activations(license_id);

    CREATE TABLE IF NOT EXISTS vida_searches (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      full_name TEXT NOT NULL,
      contexto TEXT NOT NULL DEFAULT '',
      criada_em TEXT NOT NULL,
      estado TEXT NOT NULL DEFAULT 'pronta' CHECK (estado IN ('pronta', 'parcial', 'vazio')),
      resumo TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_vida_searches_user ON vida_searches(user_id, criada_em);

    CREATE TABLE IF NOT EXISTS vida_findings (
      id TEXT PRIMARY KEY,
      search_id TEXT NOT NULL REFERENCES vida_searches(id) ON DELETE CASCADE,
      tipo TEXT NOT NULL CHECK (tipo IN ('perfil', 'noticia', 'publicacao', 'imagem')),
      titulo TEXT NOT NULL,
      url TEXT NOT NULL,
      fonte TEXT NOT NULL DEFAULT '',
      dominio TEXT NOT NULL DEFAULT '',
      data_publicacao TEXT NOT NULL DEFAULT '',
      resumo TEXT NOT NULL DEFAULT '',
      imagem_url TEXT NOT NULL DEFAULT '',
      veredicto TEXT NOT NULL DEFAULT '' CHECK (veredicto IN ('', 'verdadeiro', 'especulacao', 'falso')),
      marcado_em TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_vida_findings_search ON vida_findings(search_id);

    CREATE TABLE IF NOT EXISTS vida_sources (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      tipo TEXT NOT NULL CHECK (tipo IN ('perfil', 'artigo', 'documento', 'texto')),
      titulo TEXT NOT NULL DEFAULT '',
      url TEXT NOT NULL DEFAULT '',
      nome TEXT NOT NULL DEFAULT '',
      mime TEXT NOT NULL DEFAULT '',
      texto TEXT NOT NULL DEFAULT '',
      caracteres INTEGER NOT NULL DEFAULT 0,
      estado TEXT NOT NULL DEFAULT 'proposta' CHECK (estado IN ('proposta', 'aprovada', 'rejeitada')),
      etapa TEXT NOT NULL DEFAULT 'adulto',
      narrativa TEXT NOT NULL DEFAULT '',
      factos_json TEXT NOT NULL DEFAULT '{}',
      criada_em TEXT NOT NULL,
      atualizada_em TEXT NOT NULL,
      aprovada_em TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_vida_sources_user ON vida_sources(user_id, criada_em);

    CREATE TABLE IF NOT EXISTS books (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      categoria TEXT NOT NULL,
      titulo TEXT NOT NULL,
      publico TEXT NOT NULL DEFAULT '',
      paginas INTEGER NOT NULL DEFAULT 40,
      fontes_json TEXT NOT NULL DEFAULT '[]',
      etapas_json TEXT NOT NULL DEFAULT '[]',
      estado TEXT NOT NULL DEFAULT 'rascunho' CHECK (estado IN ('rascunho', 'em_edicao', 'aprovado')),
      privado INTEGER NOT NULL DEFAULT 0,
      ficcao INTEGER NOT NULL DEFAULT 0,
      criado_em TEXT NOT NULL,
      atualizado_em TEXT NOT NULL,
      aprovado_em TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_books_user ON books(user_id, criado_em);

    -- Nos livros privados (diário, cartas) o servidor guarda só a cifra: titulo, resumo e
    -- texto ficam vazios e o conteúdo vive na coluna cifrado (§14.4).
    CREATE TABLE IF NOT EXISTS book_chapters (
      book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      numero INTEGER NOT NULL,
      titulo TEXT NOT NULL DEFAULT '',
      resumo TEXT NOT NULL DEFAULT '',
      texto TEXT NOT NULL DEFAULT '',
      cifrado TEXT NOT NULL DEFAULT '',
      palavras INTEGER NOT NULL DEFAULT 0,
      estado TEXT NOT NULL DEFAULT 'vazio' CHECK (estado IN ('vazio', 'gerado', 'revisto', 'aprovado')),
      ficcao INTEGER NOT NULL DEFAULT 0,
      criado_em TEXT NOT NULL,
      atualizado_em TEXT NOT NULL,
      PRIMARY KEY (book_id, numero)
    );

    CREATE TABLE IF NOT EXISTS book_shares (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      title TEXT NOT NULL,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      max_unlocks INTEGER,
      unlock_count INTEGER NOT NULL DEFAULT 0,
      revoked_at TEXT,
      created_at TEXT NOT NULL,
      sections_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_shares_user ON book_shares(user_id);

    -- ---------- Camada comercial (§15) ----------

    -- Pacotes vendidos: o GB define a quota de sync e o preço é do negócio.
    CREATE TABLE IF NOT EXISTS packages (
      id TEXT PRIMARY KEY,
      nome TEXT NOT NULL,
      gb INTEGER NOT NULL CHECK (gb BETWEEN 1 AND 1000),
      preco_centavos INTEGER NOT NULL DEFAULT 0 CHECK (preco_centavos >= 0),
      moeda TEXT NOT NULL DEFAULT 'EUR',
      ativo INTEGER NOT NULL DEFAULT 1,
      ordem INTEGER NOT NULL DEFAULT 0,
      criado_em TEXT NOT NULL,
      atualizado_em TEXT NOT NULL
    );

    -- Pedidos de licença. Guarda só metadados do pedido: nenhum conteúdo do cliente.
    CREATE TABLE IF NOT EXISTS license_requests (
      id TEXT PRIMARY KEY,
      referencia TEXT NOT NULL UNIQUE,
      token_hash TEXT NOT NULL,
      nome TEXT NOT NULL,
      email TEXT NOT NULL,
      telefone TEXT NOT NULL,
      pais TEXT NOT NULL,
      cidade TEXT NOT NULL,
      package_id TEXT,
      package_nome TEXT NOT NULL,
      package_gb INTEGER NOT NULL,
      livro_nome TEXT NOT NULL,
      estado TEXT NOT NULL DEFAULT 'pedido'
        CHECK (estado IN ('pedido', 'comprovativo_recebido', 'pago', 'aprovado', 'entregue', 'recusado')),
      comprovativo_ficheiro TEXT,
      comprovativo_mime TEXT,
      comprovativo_bytes INTEGER,
      comprovativo_em TEXT,
      entrega_estado TEXT NOT NULL DEFAULT 'nao_aplicavel'
        CHECK (entrega_estado IN ('nao_aplicavel', 'por_enviar', 'enviado')),
      entrega_mensagem TEXT,
      entrega_em TEXT,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      license_id TEXT REFERENCES licenses(id) ON DELETE SET NULL,
      nota_recusa TEXT,
      criado_em TEXT NOT NULL,
      atualizado_em TEXT NOT NULL,
      aprovado_em TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_license_requests_estado ON license_requests(estado, criado_em);
    CREATE INDEX IF NOT EXISTS idx_license_requests_email ON license_requests(email);

    -- Contadores da referência de pagamento (prefixo + ano + sequência).
    CREATE TABLE IF NOT EXISTS reference_counters (
      ano INTEGER PRIMARY KEY,
      proximo INTEGER NOT NULL DEFAULT 1
    );

    -- Definições que o admin altera sem deploy (dados de pagamento, prefixo da referência).
    CREATE TABLE IF NOT EXISTS settings (
      chave TEXT PRIMARY KEY,
      valor TEXT NOT NULL,
      atualizado_em TEXT NOT NULL
    );

    -- Auditoria de tudo o que o admin faz. Só ids e ações: sem dados pessoais nem conteúdo.
    -- Colaboração à distância (§18): link público, memórias enviadas, convites.
    CREATE TABLE IF NOT EXISTS collab_links (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token TEXT NOT NULL UNIQUE,
      owner_name TEXT NOT NULL,
      stage TEXT,
      question TEXT,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      revoked_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_collab_links_user ON collab_links(user_id);

    CREATE TABLE IF NOT EXISTS collab_submissions (
      id TEXT PRIMARY KEY,
      link_id TEXT NOT NULL REFERENCES collab_links(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      author_name TEXT NOT NULL,
      author_email TEXT NOT NULL,
      title TEXT NOT NULL,
      narrative TEXT NOT NULL,
      transcribed INTEGER NOT NULL DEFAULT 0,
      media_type TEXT,
      media_name TEXT,
      media_path TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
      created_at TEXT NOT NULL,
      reviewed_at TEXT,
      thanks_sent_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_collab_sub_user ON collab_submissions(user_id, status);
    CREATE INDEX IF NOT EXISTS idx_collab_sub_link ON collab_submissions(link_id);

    CREATE TABLE IF NOT EXISTS collab_invites (
      id TEXT PRIMARY KEY,
      link_id TEXT NOT NULL REFERENCES collab_links(id) ON DELETE CASCADE,
      email TEXT NOT NULL,
      sent_at TEXT NOT NULL,
      sent INTEGER NOT NULL DEFAULT 0
    );

    -- Ethical Will entregue por email (§19): envelope cifrado e o estado dos dois emails.
    CREATE TABLE IF NOT EXISTS seals (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token TEXT NOT NULL UNIQUE,
      owner_email TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL DEFAULT 'ethical-will',
      recipient TEXT NOT NULL,
      recipient_email TEXT NOT NULL,
      sealed_by TEXT NOT NULL DEFAULT '',
      sealed_at TEXT NOT NULL,
      open_date TEXT NOT NULL,
      envelope TEXT NOT NULL,
      created_at TEXT NOT NULL,
      welcome_estado TEXT NOT NULL DEFAULT 'por_enviar'
        CHECK (welcome_estado IN ('por_enviar', 'enviado')),
      welcome_em TEXT NOT NULL DEFAULT '',
      open_estado TEXT NOT NULL DEFAULT 'por_enviar'
        CHECK (open_estado IN ('por_enviar', 'enviado')),
      open_em TEXT NOT NULL DEFAULT '',
      opened_em TEXT NOT NULL DEFAULT '',
      revoked_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_seals_user ON seals(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_seals_vencidas ON seals(open_date, open_estado);

    CREATE TABLE IF NOT EXISTS admin_audit (
      id TEXT PRIMARY KEY,
      admin_user_id TEXT,
      acao TEXT NOT NULL,
      alvo_tipo TEXT NOT NULL DEFAULT '',
      alvo_id TEXT NOT NULL DEFAULT '',
      detalhe_json TEXT NOT NULL DEFAULT '{}',
      criado_em TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_admin_audit_criado ON admin_audit(criado_em);
  `);

  // Colunas acrescentadas depois da primeira versão (ALTER idempotente).
  addColumnIfMissing(db, 'users', 'quota_bytes', 'INTEGER');
  addColumnIfMissing(db, 'users', 'license_id', 'TEXT');
  addColumnIfMissing(db, 'users', 'must_change_password', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing(db, 'users', 'updated_at', 'TEXT');
  addColumnIfMissing(db, 'licenses', 'user_id', 'TEXT');
  addColumnIfMissing(db, 'licenses', 'package_gb', 'INTEGER');

  if (defaultPackages) seedDefaultPackages(db);
  return db;
}

function addColumnIfMissing(db, table, column, definition) {
  const columns = db
    .prepare(`PRAGMA table_info(${table})`)
    .all()
    .map((c) => c.name);
  if (!columns.includes(column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

/**
 * Pacotes iniciais. Os preços vêm do ambiente (PACKAGE_*_CENTS) para sobreviverem à
 * recriação da base; 0 significa «por anunciar» e o painel pode sempre trocá-los.
 * @param {object} db
 * @param {{packagePrices?: object, packageCurrency?: string}} [config]
 */
export function seedDefaultPackages(db, config = {}) {
  const prices = config.packagePrices || {};
  const moeda = config.packageCurrency || 'AOA';
  // Uma base que já exista pode ter os pacotes a 0: completa-os com os valores do
  // ambiente sem tocar em preços que o admin já tenha definido.
  const fill = db.prepare(
    'UPDATE packages SET preco_centavos = ?, moeda = ?, atualizado_em = ? WHERE id = ? AND preco_centavos = 0',
  );
  const stamp = new Date().toISOString();
  Object.entries(prices).forEach(([id, cents]) => {
    if (Number.isInteger(cents) && cents > 0) fill.run(cents, moeda, stamp, id);
  });
  const count = db.prepare('SELECT COUNT(*) AS c FROM packages').get().c;
  if (count > 0) return;
  const now = stamp;
  const insert = db.prepare(
    `INSERT INTO packages (id, nome, gb, preco_centavos, moeda, ativo, ordem, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)`,
  );
  [
    ['pkg_1gb', 'Essencial', 1, 1],
    ['pkg_5gb', 'Família', 5, 2],
    ['pkg_20gb', 'Arquivo', 20, 3],
  ].forEach(([id, nome, gb, ordem]) =>
    insert.run(id, nome, gb, priceOrZero(prices[id]), moeda, ordem, now, now),
  );
}

function priceOrZero(value) {
  return Number.isInteger(value) && value > 0 ? value : 0;
}
