// Arranque do servidor HTTP — `npm start`.
import http from 'node:http';
import { loadConfig, assertConfig } from './config.js';
import { openDb } from './db.js';
import { createApp } from './app.js';
import { loadOrCreateLicenseKeys } from './license.js';
import { createMailer } from './mail.js';
import { ligarEntregas } from './seals/delivery.js';
import { ligarDigest } from './digest/index.js';
import { hashPassword, nowIso, randomId } from './crypto.js';
import { applySchema } from './schema.js';
import { prepararPasta } from './blobs/index.js';

export async function buildServer(overrides = {}) {
  const {
    vidaProviders,
    booksProviders,
    vozProviders,
    conversaProviders,
    seguimentoProviders,
    importProviders,
    ilustrarProviders,
    mailer,
    ...configOverrides
  } = overrides;
  const config = { ...loadConfig(), ...configOverrides };
  assertConfig(config);
  const db = openDb(config.dbPath);
  prepararPasta(config);
  applySchema(db);
  const keys = loadOrCreateLicenseKeys(config, { allowGenerate: config.nodeEnv !== 'production' });
  const mail = mailer || createMailer(config);
  const app = createApp({
    config,
    db,
    keys,
    vidaProviders,
    booksProviders,
    vozProviders,
    conversaProviders,
    seguimentoProviders,
    importProviders,
    ilustrarProviders,
    mailer: mail,
  });

  // Bootstrap do admin por variáveis de ambiente (só se não existir).
  if (config.adminEmail && config.adminPassword) {
    const email = config.adminEmail.trim().toLowerCase();
    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (!existing) {
      if (config.adminPassword.length < 8) {
        throw new Error('ADMIN_PASSWORD deve ter pelo menos 8 caracteres.');
      }
      const hash = await hashPassword(config.adminPassword);
      db.prepare(
        "INSERT INTO users (id, email, password_hash, display_name, role, created_at) VALUES (?, ?, ?, ?, 'admin', ?)",
      ).run(randomId('usr'), email, hash, 'Administrador', nowIso());
      console.log(`Admin inicial criado: ${email}`);
    }
  }

  // Ethical Will por email (§19): as cartas cuja data chegou saem mesmo sem ninguém abrir a app.
  const pararEntregas = config.nodeEnv === 'test' ? () => {} : ligarEntregas({ db, config, mailer: mail });

  // Pergunta da semana (§23): o email sai no primeiro acordar do servidor depois da hora.
  const pararDigest = config.nodeEnv === 'test' ? () => {} : ligarDigest({ db, config, mailer: mail });

  const server = http.createServer((req, res) => {
    app.handle(req, res);
  });

  return { server, config, db, keys, app, pararEntregas, pararDigest };
}

if (import.meta.url === `file://${process.argv[1]}`) {
    const { server, config, pararEntregas, pararDigest } = await buildServer();
  server.listen(config.port, config.host, () => {
    console.log(`livro-vivo-server ${config.appVersion} em http://${config.host}:${config.port}`);
  });
  const shutdown = () => {
    pararEntregas();
    pararDigest();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
