// Copia o cliente (`app/`) para `desktop/dist/` — pasta que o Tauri embute no binário.
// Uso: node scripts/prepare-app.mjs [--app <pasta-do-cliente>]
// Nota: o cliente ES-modular NÃO deve ser aberto por file://; este passo existe só para o Tauri.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(__dirname, '..');

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const appDir = path.resolve(arg('app') || process.env.APP_DIR || path.join(desktopDir, '..', 'app'));
const distDir = path.resolve(arg('out') || process.env.DIST_DIR || path.join(desktopDir, 'dist'));

if (!fs.existsSync(appDir)) {
  console.error(`[prepare-app] Pasta do cliente não encontrada: ${appDir}`);
  console.error('Coloque o cliente em `app/` na raiz do pacote ou passe --app <pasta>.');
  process.exit(1);
}
if (!fs.existsSync(path.join(appDir, 'index.html'))) {
  console.error(`[prepare-app] ${appDir} não contém index.html — não parece ser o cliente web.`);
  process.exit(1);
}

const EXCLUDE_DIRS = new Set(['node_modules', '.git', 'coverage', '.cache', 'test', 'tests', '__tests__']);
const EXCLUDE_FILES = [/\.map$/i, /\.md$/i, /^package(-lock)?\.json$/i, /^eslint\.config\./i, /^prettier/i, /^vitest\.config\./i, /^\./];

let copied = 0;
function shouldCopyFile(name, isRoot) {
  if (name === 'README.md' || name === 'index.html') return true;
  return !EXCLUDE_FILES.some((re) => re.test(name));
}

function copyDir(src, dest, depth = 0) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      if (EXCLUDE_DIRS.has(entry.name)) continue;
      copyDir(s, d, depth + 1);
    } else if (entry.isFile()) {
      if (!shouldCopyFile(entry.name, depth === 0)) continue;
      fs.copyFileSync(s, d);
      copied += 1;
    }
  }
}

fs.rmSync(distDir, { recursive: true, force: true });
copyDir(appDir, distDir);
console.log(`[prepare-app] ${copied} ficheiros copiados de ${appDir} para ${distDir}`);
