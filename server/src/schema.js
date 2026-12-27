// Esquema SQL idempotente — executado em cada arranque/migração.
// Princípio: a BD só guarda ciphertext do sync e metadados; nunca conteúdo em claro de sync.
import { PLANOS } from './comercial/planos.js';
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

    -- Quotas dos pacotes (§15.9): uma linha por utilizador, funcionalidade e mês.
    CREATE TABLE IF NOT EXISTS usage_counters (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      funcionalidade TEXT NOT NULL,
      periodo TEXT NOT NULL,
      contagem INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, funcionalidade, periodo)
    );

    -- Pergunta da semana (§23): quem quer recebe uma pergunta por email, uma vez por semana.
    CREATE TABLE IF NOT EXISTS digests (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      email TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 0,
      enviados INTEGER NOT NULL DEFAULT 0,
      last_sent_at TEXT NOT NULL DEFAULT '',
      next_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_digests_vencidos ON digests(enabled, next_at);

    -- Ficheiros dos utilizadores (§28): índice do que está no disco do servidor. A cifra
    -- vive em ficheiros, não na base; a base guarda só o tamanho e o resumo.
    CREATE TABLE IF NOT EXISTS blob_index (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      bytes INTEGER NOT NULL,
      sha256 TEXT NOT NULL DEFAULT '',
      mime TEXT NOT NULL DEFAULT 'application/octet-stream',
      criado_em TEXT NOT NULL,
      atualizado_em TEXT NOT NULL,
      PRIMARY KEY (user_id, id)
    );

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
  // Pacotes por funcionalidades (§15.9): preço anual e mensal, o que inclui e os limites.
  addColumnIfMissing(db, 'packages', 'descricao', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing(db, 'packages', 'preco_anual_centavos', 'INTEGER');
  addColumnIfMissing(db, 'packages', 'preco_mensal_centavos', 'INTEGER');
  addColumnIfMissing(db, 'packages', 'inclui_json', "TEXT NOT NULL DEFAULT '{}'");
  addColumnIfMissing(db, 'packages', 'limites_json', "TEXT NOT NULL DEFAULT '{}'");
  // O pedido guarda o ciclo e o valor a pagar (o preço muda sem reescrever a história).
  addColumnIfMissing(db, 'license_requests', 'package_ciclo', "TEXT NOT NULL DEFAULT 'anual'");
  addColumnIfMissing(db, 'license_requests', 'valor_centavos', 'INTEGER');
  // A licença sabe de que pacote veio (para as quotas saberem o que o utilizador pode).
  addColumnIfMissing(db, 'licenses', 'package_id', 'TEXT');
  addColumnIfMissing(db, 'licenses', 'ciclo', "TEXT NOT NULL DEFAULT 'anual'");
  // Livro do zero (§25): o formulário editorial do autor fica guardado com o livro.
  addColumnIfMissing(db, 'books', 'briefing_json', "TEXT NOT NULL DEFAULT ''");
  // Vídeo selado (§26.4): a cifra do ficheiro acompanha a carta; o servidor nunca vê o vídeo.
  addColumnIfMissing(db, 'seals', 'media_mime', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing(db, 'seals', 'media_envelope', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing(db, 'seals', 'titulo', "TEXT NOT NULL DEFAULT ''");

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
 * Pacotes iniciais (§15.9): três planos por funcionalidades, com preço anual e mensal.
 * Os valores vivem em `comercial/planos.js`; o ambiente só pode trocar os preços anuais
 * (PACKAGE_ESSENCIAL_CENTS, PACKAGE_FAMILIA_CENTS, PACKAGE_ARQUIVO_CENTS), e o painel
 * pode sempre ajustá-los depois. O que já existir na base não é reescrito.
 * @param {object} db
 * @param {{packagePrices?: object, packageCurrency?: string}} [config]
 */
export function seedDefaultPackages(db, config = {}) {
  const moeda = config.packageCurrency || 'AOA';
  const precos = config.packagePrices || {};
  const envAnual = {
    pkg_essencial: precos.pkg_essencial,
    pkg_familia: precos.pkg_familia,
    pkg_arquivo: precos.pkg_arquivo,
  };
  const stamp = new Date().toISOString();

  // Os pacotes por GB da versão anterior deixam de existir: nada os referencia.
  db.prepare(
    "DELETE FROM packages WHERE id IN ('pkg_1gb', 'pkg_5gb', 'pkg_20gb')",
  ).run();

  const existe = db.prepare('SELECT id FROM packages WHERE id = ?');
  const inserir = db.prepare(
    `INSERT INTO packages
       (id, nome, descricao, gb, preco_centavos, preco_anual_centavos, preco_mensal_centavos,
        moeda, inclui_json, limites_json, ativo, ordem, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
  );
  const atualizar = db.prepare(
    `UPDATE packages SET nome = ?, descricao = ?, gb = ?, inclui_json = ?, limites_json = ?,
       moeda = ?, atualizado_em = ? WHERE id = ?`,
  );
  const preco = db.prepare(
    'UPDATE packages SET preco_centavos = ?, preco_anual_centavos = ?, preco_mensal_centavos = ?, atualizado_em = ? WHERE id = ?',
  );

  PLANOS.forEach((plano) => {
    const anual = Number.isInteger(envAnual[plano.id]) && envAnual[plano.id] > 0
      ? envAnual[plano.id]
      : plano.precoAnualCentavos;
    // O mensal acompanha sempre o anual: anual/12 + 10%, arredondado ao kwanza.
    const mensal = Math.round((anual / 12) * 1.1);
    if (existe.get(plano.id)) {
      atualizar.run(
        plano.nome,
        plano.descricao,
        plano.gb,
        JSON.stringify(plano.inclui),
        JSON.stringify(plano.limites),
        moeda,
        stamp,
        plano.id,
      );
      // Um preço já definido (pelo painel) não é reescrito a cada arranque; um preço
      // a 0 é «por anunciar» e recebe o do plano ou o do ambiente.
      const atual = db
        .prepare('SELECT preco_anual_centavos AS anual, preco_centavos AS legado FROM packages WHERE id = ?')
        .get(plano.id);
      if (!atual || !atual.anual || atual.anual === 0) {
        preco.run(anual, anual, mensal, stamp, plano.id);
      }
    } else {
      inserir.run(
        plano.id,
        plano.nome,
        plano.descricao,
        plano.gb,
        anual,
        anual,
        mensal,
        moeda,
        JSON.stringify(plano.inclui),
        JSON.stringify(plano.limites),
        plano.ordem,
        stamp,
        stamp,
      );
    }
  });
}
