#!/usr/bin/env node
// Empacota o O Livro Vivo v2 num único zip: livro-vivo-v2.zip
// Uso:
//   node scripts/package.mjs            (exige app/index.html — pacote final completo)
//   node scripts/package.mjs --partial  (sem app/ → livro-vivo-v2-sem-app.zip)
//   node scripts/package.mjs --app <pasta>  (usa um app/ alternativo)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const partial = process.argv.includes('--partial');
const appDir = path.resolve(arg('app') || path.join(root, 'app'));

function fail(msg) {
  console.error(`[package] ${msg}`);
  process.exit(1);
}

// 1) Validações mínimas do pacote
const required = [
  'README.md',
  'docker-compose.yml',
  'docs/api-contract.md',
  'server/package.json',
  'server/src/server.js',
  'desktop/src-tauri/tauri.conf.json',
  'desktop/package.json',
];
for (const rel of required) {
  if (!fs.existsSync(path.join(root, rel))) fail(`em falta: ${rel}`);
}
if (!partial) {
  if (!fs.existsSync(appDir) || !fs.existsSync(path.join(appDir, 'index.html'))) {
    fail(
      `cliente não encontrado em ${appDir} (sem index.html). Coloque o app/ do Claude ou use --partial.`,
    );
  }
}

// 2) Staging limpo
const pkgName = partial ? 'livro-vivo-v2-sem-app' : 'livro-vivo-v2';
const stageRoot = path.join(root, '.package-stage');
const stage = path.join(stageRoot, 'livro-vivo-v2');
const outZip = path.join(root, `${pkgName}.zip`);
fs.rmSync(stageRoot, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });

const EXCLUDE_DIRS = new Set([
  'node_modules',
  '.git',
  'data',
  'target',
  'dist',
  'dist-portable',
  'dist-single',
  '.package-stage',
  'coverage',
]);
const EXCLUDE_FILES = [/^\.env$/, /\.sqlite($|-)/, /\.zip$/, /^package-lock\.json$/];

function copyDir(src, dest, relTop) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      if (EXCLUDE_DIRS.has(entry.name)) continue;
      copyDir(s, d, relTop);
    } else if (entry.isFile()) {
      if (EXCLUDE_FILES.some((re) => re.test(entry.name))) continue;
      fs.copyFileSync(s, d);
    }
  }
}

const topEntries = ['README.md', 'docker-compose.yml', '.env.example', 'docs', 'server', 'desktop', '.github'];
for (const rel of topEntries) {
  const src = path.join(root, rel);
  if (!fs.existsSync(src)) continue;
  const stat = fs.statSync(src);
  if (stat.isDirectory()) copyDir(src, path.join(stage, rel), rel);
  else fs.copyFileSync(src, path.join(stage, rel));
}
// scripts/package.mjs e scripts/README do empacotador (opcional no pacote)
if (fs.existsSync(path.join(root, 'scripts'))) {
  copyDir(path.join(root, 'scripts'), path.join(stage, 'scripts'), 'scripts');
}
if (!partial) {
  copyDir(appDir, path.join(stage, 'app'), 'app');
}
// package-lock do server é útil para npm ci reprodutível: incluir explicitamente
if (fs.existsSync(path.join(root, 'server', 'package-lock.json'))) {
  fs.mkdirSync(path.join(stage, 'server'), { recursive: true });
  fs.copyFileSync(
    path.join(root, 'server', 'package-lock.json'),
    path.join(stage, 'server', 'package-lock.json'),
  );
}

// 3) Zip: usa `zip` se existir, senão Python zipfile.
if (fs.existsSync(outZip)) fs.rmSync(outZip, { force: true });
let zipped = false;
try {
  execFileSync('zip', ['-r', '-q', outZip, 'livro-vivo-v2'], { cwd: stageRoot });
  zipped = true;
} catch {
  zipped = false;
}
if (!zipped) {
  try {
    execFileSync(
      'python3',
      [
        '-c',
        `import zipfile,os,sys
root=sys.argv[1]; out=sys.argv[2]
with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as z:
    for base,_,files in os.walk(root):
        for f in files:
            p=os.path.join(base,f)
            z.write(p, os.path.relpath(p, os.path.dirname(root)))`,
        stageRoot,
        outZip,
      ],
      { stdio: 'inherit' },
    );
    zipped = true;
  } catch {
    zipped = false;
  }
}
fs.rmSync(stageRoot, { recursive: true, force: true });
if (!zipped) fail('não foi possível criar o zip (instale `zip` ou tenha python3).');

const size = fs.statSync(outZip).size;
console.log(`[package] criado ${outZip} (${(size / 1024).toFixed(1)} KiB)`);
if (partial) {
  console.log('[package] AVISO: pacote parcial (sem app/). Quando o cliente chegar, corra sem --partial.');
}
