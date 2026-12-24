/** Gera sw.js com a lista do shell e uma versão calculada a partir do conteúdo. */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const walk = (dir) =>
  readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`],
  );

const shell = ['index.html', 'manifest.webmanifest', ...walk('src'), ...walk('assets')].sort();
const template = readFileSync(join(root, 'scripts/sw.template.js'), 'utf8');
const hash = createHash('sha256').update(template);
shell.forEach((f) => hash.update(f).update(readFileSync(join(root, f))));
const version = hash.digest('hex').slice(0, 12);

writeFileSync(
  join(root, 'sw.js'),
  template
    .replace("'__VERSION__'", `'${version}'`)
    .replace("['__SHELL__']", JSON.stringify(['./', ...shell], null, 2)),
);
console.log(`sw.js: ${shell.length} ficheiros, versão ${version}`);
