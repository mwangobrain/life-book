// OPÇÃO LIMITADA (fora do caminho principal): um único ficheiro HTML com o cliente
// empacotado em IIFE via esbuild — pode ser aberto por duplo clique (file://).
// Limitações (documentadas em desktop/README.md): sem PWA/service worker, sem sync
// (CORS bloqueia pedidos a partir de file://), armazenamento IndexedDB instável em
// file:// nalguns browsers. O modo portátil suportado é o executável Tauri.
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
const outFile = path.resolve(
  arg('out') || path.join(desktopDir, 'dist-single', 'O-Livro-Vivo-2.0.0-offline.html'),
);

let esbuild;
try {
  esbuild = await import('esbuild');
} catch {
  console.error('[single-file] esbuild não instalado. Corra `npm install` em desktop/ primeiro.');
  process.exit(1);
}

const indexPath = path.join(appDir, 'index.html');
if (!fs.existsSync(indexPath)) {
  console.error(`[single-file] index.html não encontrado em ${appDir}`);
  process.exit(1);
}

let html = fs.readFileSync(indexPath, 'utf8');
const notices = [];
const baseUrl = `file://${appDir}/`;

async function bundleScript(srcAttr) {
  const entry = path.resolve(appDir, srcAttr.replace(/^\.\//, ''));
  if (!fs.existsSync(entry)) throw new Error(`Script não encontrado: ${entry}`);
  const result = await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    format: 'iife',
    target: ['es2020'],
    write: false,
    sourcemap: false,
    logLevel: 'warning',
  });
  return result.outputFiles[0].text;
}

// 1) Inline de scripts module externos → IIFE
const scriptTagRe = /<script\b([^>]*)\bsrc=["']([^"']+)["']([^>]*)><\/script>/gi;
const tags = [...html.matchAll(scriptTagRe)];
for (const m of tags) {
  const attrs = `${m[1]} ${m[3]}`;
  if (!/type=["']module["']/i.test(attrs)) continue;
  try {
    const code = await bundleScript(m[2]);
    html = html.replace(m[0], `<script>\n${code}\n</script>`);
    notices.push(`bundle: ${m[2]}`);
  } catch (err) {
    console.error(`[single-file] falha a empacotar ${m[2]}: ${err.message}`);
    process.exit(1);
  }
}
if (/<script\b[^>]*type=["']module["'][^>]*>[\s\S]*?<\/script>/i.test(html)) {
  notices.push('AVISO: existe <script type="module"> inline; não foi empacotado.');
}

// 2) Inline de CSS externo
const linkTagRe = /<link\b([^>]*)\brel=["']stylesheet["']([^>]*)>/gi;
for (const m of [...html.matchAll(linkTagRe)]) {
  const href = /href=["']([^"']+)["']/i.exec(m[0])?.[1];
  if (!href || /^https?:/i.test(href)) continue;
  const cssPath = path.resolve(appDir, href.replace(/^\.\//, ''));
  if (fs.existsSync(cssPath)) {
    const css = fs.readFileSync(cssPath, 'utf8').replace(/url\((['"]?)\.\//g, 'url($1');
    html = html.replace(m[0], `<style>\n${css}\n</style>`);
    notices.push(`css: ${href}`);
  }
}

// 3) Remover manifest PWA (não há service worker neste build)
html = html.replace(/<link\b[^>]*rel=["']manifest["'][^>]*>\s*/gi, '');

const banner = `<!--
  O Livro Vivo v2 — build de ficheiro único (IIFE, esbuild)
  AVISO: opção limitada para uso sem instalador.
  - Sem PWA / service worker
  - Sem sincronização online (CORS bloqueia pedidos a partir de file://)
  - O IndexedDB em file:// é instável nalguns browsers — faça export regular.
  O modo portátil recomendado é o executável Tauri (ver desktop/README.md).
-->
`;
if (!html.startsWith('<!--')) html = banner + html;

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, html, 'utf8');
console.log(`[single-file] gerado ${outFile}`);
for (const n of notices) console.log(`  - ${n}`);
void baseUrl;
