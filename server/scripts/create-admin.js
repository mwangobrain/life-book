// CLI: cria (ou promove) um utilizador admin.
// Uso: npm run admin:create -- --email a@b.c --password 'password-forte'
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db.js';
import { applySchema } from '../src/schema.js';
import { hashPassword, nowIso, randomId } from '../src/crypto.js';

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const email = (arg('email') || '').trim().toLowerCase();
const password = arg('password');
if (!email || !password) {
  console.error('Uso: npm run admin:create -- --email a@b.c --password "password-forte"');
  process.exit(1);
}
if (password.length < 8) {
  console.error('A palavra-passe deve ter pelo menos 8 caracteres.');
  process.exit(1);
}

const config = loadConfig();
const db = openDb(config.dbPath);
applySchema(db);
const existing = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
if (existing) {
  db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(existing.id);
  console.log(`Utilizador existente promovido a admin: ${email}`);
} else {
  const hash = await hashPassword(password);
  db.prepare(
    "INSERT INTO users (id, email, password_hash, display_name, role, created_at) VALUES (?, ?, ?, ?, 'admin', ?)",
  ).run(randomId('usr'), email, hash, 'Administrador', nowIso());
  console.log(`Admin criado: ${email}`);
}
db.close();
