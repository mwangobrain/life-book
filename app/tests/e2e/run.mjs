/**
 * Percurso completo num Chrome real: `npm run test:e2e`.
 * CHROME_PATH indica o browser; SHOTS indica uma pasta para capturas de ecrã.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdir, readFile, readdir, writeFile, mkdtemp } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import puppeteer from 'puppeteer-core';
import { serve } from '../../scripts/serve.mjs';
import { createFakeServer } from '../helpers/fake-server.js';
import { ROUTES } from '../../src/core/constants.js';
import { V1, V1_NOTES, XSS } from '../helpers/fixtures.js';

const axe = await readFile(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const shots = process.env.SHOTS;
if (shots) await mkdir(shots, { recursive: true });
const downloads = await mkdtemp(join(tmpdir(), 'livro-'));

let site = await serve(0);
const port = site.address().port;
const base = `http://127.0.0.1:${port}/`;

// Servidor do contrato, por HTTP real, com CORS.
const api = createFakeServer();
const apiServer = createServer(async (req, res) => {
  const cors = {
    'Access-Control-Allow-Origin': req.headers.origin || '*',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Request-Id',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  };
  if (req.method === 'OPTIONS') return res.writeHead(204, cors).end();
  let body = '';
  for await (const chunk of req) body += chunk;
  const out = await api.handle(req.method, req.url, req.headers, body ? JSON.parse(body) : null);
  res.writeHead(out.status, { ...cors, 'Content-Type': 'application/json' });
  return res.end(out.status === 204 ? undefined : JSON.stringify(out.body));
});
await new Promise((r) => apiServer.listen(0, '127.0.0.1', r));
const apiUrl = `http://127.0.0.1:${apiServer.address().port}`;

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome-stable',
  args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
});
const problems = [];
const external = [];

async function openPage(context) {
  const page = await context.newPage();
  await page.setViewport({ width: 1280, height: 900 });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text()}`));
  page.on('request', (r) => {
    if (/^https?:/.test(r.url()) && !r.url().startsWith(base) && !r.url().startsWith(apiUrl)) {
      external.push(r.url());
    }
  });
  return page;
}
async function fill(page, label, value) {
  const id = await page.evaluate((text) => {
    const labels = [...document.querySelectorAll('label[for]')].filter((l) => l.checkVisibility());
    const label_ = labels.reverse().find((l) => l.firstChild.textContent === text);
    return label_ && label_.htmlFor;
  }, label);
  assert.ok(id, `campo “${label}” não encontrado`);
  await page.$eval(
    `#${id}`,
    (el, v) => {
      el.value = v;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    },
    value,
  );
}
async function click(page, text, within = 'body') {
  await page.waitForFunction(
    (t, w) =>
      [...document.querySelectorAll(`${w} button, ${w} a, ${w} label.chip, ${w} label.check`)].some(
        (e) => e.checkVisibility() && e.textContent.trim().startsWith(t),
      ),
    { timeout: 8000 },
    text,
    within,
  );
  await page.evaluate(
    (t, w) => {
      const all = [
        ...document.querySelectorAll(`${w} button, ${w} a, ${w} label.chip, ${w} label.check`),
      ];
      all.find((e) => e.checkVisibility() && e.textContent.trim().startsWith(t)).click();
    },
    text,
    within,
  );
}
const sees = (page, text, timeout = 10000) =>
  page.waitForFunction((t) => document.body.innerText.includes(t), { timeout }, text);
async function go(page, route) {
  await page.evaluate((r) => {
    location.hash = r;
  }, route);
  await page.waitForSelector(`#route-${route.split('?')[0]}`);
}
const shot = (page, name) =>
  shots && page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });

async function onboard(page, name) {
  await page.goto(base);
  await sees(page, 'A tua vida, contada por ti.');
  await fill(page, 'Nome completo', name);
  await fill(page, 'Data de nascimento', '1958-03-12');
  await fill(page, 'Palavra-passe', 'segredo');
  await fill(page, 'Repete a palavra-passe', 'segredo');
  await click(page, 'Começar o meu livro');
  await sees(page, 'O livro da vida de');
}
async function tell(page, stage, title, narrative, emotions = [], extra = {}) {
  await go(page, `pergunta?etapa=${stage}`);
  await fill(page, 'Título', title);
  await fill(page, 'O que aconteceu', narrative);
  for (const [k, v] of Object.entries(extra)) await fill(page, k, v);
  for (const e of emotions) await click(page, e, '#main');
  await click(page, 'Guardar memória');
  await page.waitForSelector('#route-linha-do-tempo');
}
/** Tudo o que está guardado no browser, em texto. */
const dump = (page) =>
  page.evaluate(async () => {
    const out = [JSON.stringify(localStorage), JSON.stringify(sessionStorage)];
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise((r) => {
        const q = indexedDB.open(name);
        q.onsuccess = () => r(q.result);
      });
      for (const store of db.objectStoreNames) {
        const rows = await new Promise((r) => {
          const q = db.transaction(store).objectStore(store).getAll();
          q.onsuccess = () => r(q.result);
        });
        out.push(store, JSON.stringify(rows));
      }
      db.close();
    }
    return out.join('\n');
  });

let failed = 0;
async function step(name, fn) {
  try {
    await fn();
    console.log(`ok    ${name}`);
  } catch (error) {
    failed += 1;
    console.log(
      `FALHA ${name}\n      ${String(error.stack).split('\n').slice(0, 40).join('\n      ')}`,
    );
  }
}

const ctxA = await browser.createBrowserContext();
const page = await openPage(ctxA);
const session = await page.createCDPSession();
await session.send('Browser.setDownloadBehavior', {
  behavior: 'allow',
  downloadPath: downloads,
  browserContextId: ctxA.id,
});

await step('primeira utilização', async () => {
  await page.goto(base);
  await sees(page, 'A tua vida');
  await shot(page, '00-onboarding');
  await onboard(page, 'Ana Sebastião');
});

await step('memórias, com texto hostil mostrado como texto', async () => {
  await tell(
    page,
    'infantil',
    'A bicicleta azul',
    'O meu pai trouxe-a de Benguela, atada ao tejadilho do carro com uma corda de sisal.\nCaí logo no primeiro dia. Ainda tenho a marca no joelho.',
    ['Alegria', 'Medo', 'Saudade'],
    { Pessoas: 'pai', Lugar: 'Lobito', Bens: 'primeira bicicleta' },
  );
  await tell(
    page,
    'adolescente',
    'O professor de Matemática',
    'Disse-me que eu ia longe. Ninguém mo tinha dito.',
    ['Orgulho', 'Esperança'],
  );
  await tell(
    page,
    'juventude',
    'A primeira casa',
    'Um quarto, uma janela e um fogareiro. Era nossa.',
    ['Amor', 'Coragem'],
  );
  await tell(page, 'adulto', 'A despedida da avó', 'Choveu a noite toda.', ['Tristeza', 'Saudade']);
  await tell(page, 'maturidade', XSS, XSS, ['Serenidade'], { Pessoas: XSS, Bens: XSS });
  await sees(page, 'onerror');
});

await step('rascunho sobrevive à navegação e a etapa segue o seletor', async () => {
  await go(page, 'pergunta?etapa=infantil');
  await fill(page, 'Título', 'a meio');
  await click(page, 'Juventude', '#main');
  await page.waitForFunction(() =>
    document.querySelector('.question').textContent.includes('trabalho'),
  );
  await go(page, 'inicio');
  await go(page, 'pergunta');
  assert.equal(await page.$eval('[name=title]', (e) => e.value), 'a meio');
  assert.equal(await page.$eval('[name=stage]:checked', (e) => e.value), 'juventude');
  await click(page, 'Limpar', '#main');
  await click(page, 'Limpar', 'dialog');
  await page.waitForFunction(() => document.querySelector('[name=title]').value === '');
});

await step('pessoas: só entram no Livro por escolha', async () => {
  await go(page, 'pessoas');
  await fill(page, 'Nome', 'Luísa');
  await fill(page, 'O que esta pessoa foi para ti', 'A minha filha mais velha.');
  await click(page, 'Mostrar esta pessoa no Livro');
  await click(page, 'Adicionar pessoa');
  await sees(page, 'aparece no Livro');
  await fill(page, 'Nome', 'Tio Reservado');
  await click(page, 'Adicionar pessoa');
  await sees(page, 'fora do Livro');
  await go(page, 'livro');
  await sees(page, 'Luísa');
  assert.ok(!(await page.$eval('.book', (e) => e.textContent)).includes('Tio Reservado'));
});

await step('bens com fotografia', async () => {
  await go(page, 'bens');
  await fill(page, 'O que é', 'primeira bicicleta');
  await fill(page, 'A história deste bem', 'Azul, com campainha.');
  await click(page, 'Foi o primeiro');
  await (await page.$('#main [name=photo]')).uploadFile('assets/icons/icon-512.png');
  await click(page, 'Adicionar bem');
  await page.waitForSelector('.bem-cartao .photo img');
  await sees(page, '1 memória ligada');
});

await step('busca e edição', async () => {
  await go(page, 'busca?q=benguela');
  await sees(page, '1 memória encontrada');
  await page.click('[aria-label="Abrir a memória “A bicicleta azul”"]');
  await sees(page, 'Voltar à busca');
  await shot(page, 'memoria');
  await click(page, 'Editar', '#main');
  await page.waitForSelector('#route-pergunta');
  await fill(page, 'Lugar', 'Catumbela');
  await click(page, 'Guardar alterações');
  await sees(page, 'Catumbela');
});

await step('colaboração: aprovar põe no livro', async () => {
  await go(page, 'colaboracao');
  await fill(page, 'Nome', 'Paulo');
  await page.select('[name=scope]', 'infantil');
  await click(page, 'Adicionar colaborador');
  await sees(page, '0 pendentes');
  await click(page, 'Colaborador', '.tabs');
  await fill(
    page,
    'Quem está a escrever',
    await page.$eval('[data-key=who] option:nth-child(2)', (o) => o.value),
  );
  await sees(page, 'O que recorda Paulo');
  assert.equal(await page.$$eval('[name=stage] option', (o) => o.length), 1);
  await fill(page, 'Título', 'O quintal');
  await fill(page, 'O que aconteceu', 'Havia uma mangueira.');
  await click(page, 'Enviar para aprovação');
  await sees(page, 'à espera de aprovação');
  await click(page, 'Principal', '.tabs');
  await click(page, 'Aprovar', '#main');
  await sees(page, '1 aprovados');
  await go(page, 'livro');
  await sees(page, 'contado por Paulo');
});

await step('gravar, guardar e ouvir áudio', async () => {
  await go(page, 'audio');
  await click(page, 'Gravar', '#main');
  await sees(page, 'A gravar');
  await new Promise((r) => setTimeout(r, 1500));
  await click(page, 'Parar', '#main');
  await sees(page, 'Gravação pronta');
  await fill(page, 'Título da gravação', 'A canção da avó');
  await click(page, 'Guardar gravação');
  await sees(page, 'Gravação guardada');
  await click(page, 'Ouvir', '.records');
  await page.waitForFunction(() => document.querySelector('#main > * audio:not([hidden])'));
});

await step('vida digital: validações e notas persistem', async () => {
  await go(page, 'vida-digital');
  await click(page, 'Criar plano');
  await sees(page, '0 de 7');
  await click(page, 'Falso', '.records');
  await sees(page, '1 de 7');
  await fill(page, 'O que encontraste', 'nota do último bloco');
  await go(page, 'inicio');
  await go(page, 'vida-digital');
  await sees(page, '1 de 7');
  assert.ok(
    (await page.$$eval('.records textarea', (t) => t.map((x) => x.value))).includes(
      'nota do último bloco',
    ),
  );
});

await step('estúdio: as quatro ferramentas', async () => {
  await go(page, 'estudio');
  for (const input of (await page.$$('#main input[type=file]')).slice(0, 2)) {
    await input.uploadFile('assets/icons/icon-512.png');
  }
  await page.waitForFunction(
    () => [...document.querySelectorAll('.compare canvas[width="512"]')].length === 4,
  );
  await fill(page, 'Cortar à esquerda (%)', '25');
  await page.waitForFunction(() => document.querySelector('.compare canvas[width="384"]'));
  const before = await page.$eval('.scene', (e) => e.innerHTML);
  await fill(page, 'Palavras da memória', 'mar de Benguela');
  assert.notEqual(await page.$eval('.scene', (e) => e.innerHTML), before);
  await click(page, 'Exportar SVG');
  await sees(page, 'Ilustração exportada');
  await fill(page, 'Texto', 'Recorte de 1975');
  await click(page, 'Guardar recorte');
  await sees(page, 'Recorte sem título');
});

const LETTER = 'Sejam bons uns para os outros.';
await step('envelope: selado sem deixar rasto, abre só com a palavra-passe', async () => {
  await go(page, 'ethical-will');
  await fill(page, 'Para quem', 'Luísa');
  await fill(page, 'Mensagem', LETTER);
  await fill(page, 'Palavra-passe do envelope', 'quatro palavras boas');
  await fill(page, 'Repete a palavra-passe', 'quatro palavras boas');
  await click(page, 'Selar envelope');
  await sees(page, 'Carta selada');
  assert.ok(!(await page.evaluate(() => document.body.innerText)).includes(LETTER));
  const stored = await dump(page);
  assert.ok(stored.includes('AES-256-GCM'));
  assert.ok(!stored.includes('Sejam bons') && !stored.includes('quatro palavras'));
  await click(page, 'Abrir envelope');
  await fill(page, 'Palavra-passe do envelope', 'errada errada');
  await click(page, 'Sou Luísa', 'dialog');
  await click(page, 'Abrir', 'dialog');
  await sees(page, 'não abre este envelope');
  await fill(page, 'Palavra-passe do envelope', 'quatro palavras boas');
  await click(page, 'Abrir', 'dialog');
  await page.waitForSelector('.letter');
  assert.ok((await page.$eval('.letter', (e) => e.textContent)).includes(LETTER));
  await click(page, 'Fechar', 'dialog');
  await page.waitForFunction(() => !document.querySelector('dialog'));
  assert.ok(!(await page.evaluate(() => document.body.textContent)).includes(LETTER));
});

await step('licença de demonstração e código real', async () => {
  await go(page, 'licenca');
  await click(page, 'Usar um código de demonstração');
  await sees(page, 'Demonstração');
  await fill(page, 'Endereço do servidor', apiUrl);
  await fill(page, 'Código de licença', api.issueLicence());
  await click(page, 'Verificar código');
  await sees(page, 'Última validação');
});

await step('acessibilidade (axe, WCAG AA) em todas as rotas', async () => {
  const bad = [];
  for (const width of [1280, 390]) {
    await page.setViewport({ width, height: 850 });
    for (const { id } of ROUTES) {
      await go(page, id);
      await page.waitForFunction(() => !document.querySelector('.toast'), { timeout: 12000 });
      await page.evaluate(axe);
      const result = await page.evaluate(() =>
        window.axe.run(document, {
          runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice'],
        }),
      );
      result.violations.forEach((v) =>
        bad.push(
          `${width} ${id}: ${v.id} (${v.impact}) ${v.nodes[0].target} ${v.nodes[0].failureSummary}`,
        ),
      );
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      if (wide > 0) bad.push(`${width} ${id}: transborda ${wide}px`);
      await shot(page, `${width}-${id}`);
    }
  }
  await page.setViewport({ width: 1280, height: 900 });
  assert.deepEqual(bad, []);
});

await step('movimento reduzido desliga a pulsação', async () => {
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await go(page, 'mapa');
  assert.equal(await page.$eval('.glow', (e) => getComputedStyle(e).animationName), 'none');
  await page.emulateMediaFeatures([]);
});

await step('impressão: só o livro', async () => {
  await go(page, 'livro');
  await page.emulateMediaType('print');
  const visible = await page.evaluate(() => {
    const seen = (s) => [...document.querySelectorAll(s)].some((e) => e.checkVisibility());
    return {
      nav: seen('nav'),
      btn: seen('button'),
      guide: seen('.guide'),
      chapters: document.querySelectorAll('.chapter').length,
    };
  });
  assert.deepEqual(visible, { nav: false, btn: false, guide: false, chapters: 5 });
  await page.emulateMediaType(null);
  if (shots) await writeFile(join(shots, 'livro.pdf'), await page.pdf({ preferCSSPageSize: true }));
});

let backupFile;
await step('exportar cópia', async () => {
  await go(page, 'dados');
  await click(page, 'Exportar cópia');
  await sees(page, 'Cópia criada');
  for (let i = 0; i < 40 && !backupFile; i += 1) {
    await new Promise((r) => setTimeout(r, 100));
    backupFile = (await readdir(downloads)).find((f) => f.endsWith('.livrovivo.json'));
  }
  const data = JSON.parse(await readFile(join(downloads, backupFile), 'utf8'));
  assert.equal(data.schemaVersion, 2);
  assert.equal(data.blobs.length, 2);
});

await step('offline: com o servidor desligado, recarrega, abre tudo e guarda', async () => {
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(async () => (await caches.keys()).length === 1);
  await new Promise((r) => {
    site.close(r);
    site.closeAllConnections();
  });
  await page.setOfflineMode(true);
  await page.reload();
  await sees(page, 'Os meus dados');
  for (const { id } of ROUTES) {
    await go(page, id);
    assert.ok(!(await page.$eval('#main', (e) => e.innerText)).includes('não abriu'), id);
  }
  await tell(page, 'adulto', 'Escrita sem rede', 'E ficou.');
  await page.reload();
  await go(page, 'busca?q=sem rede');
  await sees(page, 'Escrita sem rede');
  const cached = await page.evaluate(async () => {
    const [key] = await caches.keys();
    return (await (await caches.open(key)).keys()).map((r) => r.url);
  });
  assert.ok(cached.every((u) => u.startsWith(base) && !u.includes('/api/')));
  await page.setOfflineMode(false);
  site = await serve(port);
});

await step('sair volta a pedir a palavra-passe', async () => {
  await click(page, 'Sair');
  await sees(page, 'Bem-vindo de volta');
  await shot(page, '01-login');
  await fill(page, 'Palavra-passe', 'errada');
  await click(page, 'Entrar');
  await sees(page, 'não estão certos');
  await fill(page, 'Palavra-passe', 'segredo');
  await click(page, 'Entrar');
  await sees(page, 'Sair');
});

await step('noutra janela e depois de recarregar não volta a pedir a palavra-passe', async () => {
  const outra = await openPage(ctxA);
  await outra.goto(base);
  // Entra direto no livro, na rota onde ficou; só a palavra-passe não volta a ser pedida.
  await sees(outra, 'Sair');
  assert.ok(!(await outra.$eval('body', (b) => b.innerText)).includes('Bem-vindo de volta'));
  await outra.close();
  await page.reload();
  await sees(page, 'Sair');
  assert.ok(!(await page.$eval('body', (b) => b.innerText)).includes('Bem-vindo de volta'));
});

const ctxB = await browser.createBrowserContext();
const other = await openPage(ctxB);
async function connect(p, create) {
  await go(p, 'dados');
  await fill(p, 'Endereço do servidor', apiUrl);
  await fill(p, 'Email', 'ana@exemplo.ao');
  await fill(p, 'Palavra-passe da conta', 'segredo-forte-123');
  await fill(p, 'Frase-passe de sincronização', 'uma frase só minha');
  if (create) await click(p, 'Ainda não tenho conta');
  await click(p, 'Ligar conta');
  await sees(p, 'Sincronizado. Conta', 20000);
}

await step('restaurar a cópia noutro browser, sem perder o que lá está', async () => {
  await onboard(other, 'Ana Sebastião');
  await tell(other, 'adulto', 'Só aqui', 'Memória do segundo computador.');
  await go(other, 'dados');
  await (await other.$('#main input[type=file]')).uploadFile(join(downloads, backupFile));
  await click(other, 'Restaurar', 'dialog');
  await sees(other, 'Cópia restaurada');
  await go(other, 'busca');
  await sees(other, 'Todas as memórias (7)');
  await go(other, 'audio');
  await click(other, 'Ouvir', '.records');
  await other.waitForFunction(() => document.querySelector('#main audio:not([hidden])'));
});

await step('sincronizar entre dois browsers, cifrado', async () => {
  await connect(page, true);
  await connect(other, false);
  await click(page, 'Sincronizar agora');
  await go(page, 'busca?q=segundo computador');
  await sees(page, 'Só aqui');
  assert.ok(!JSON.stringify(api.puts).includes('bicicleta'));
});

await step('servidor em baixo: indicador e fila, sem erros bloqueantes', async () => {
  await page.setOfflineMode(true);
  await tell(page, 'adulto', 'Em fila', 'Espera pela rede.');
  await go(page, 'dados');
  await click(page, 'Sincronizar agora');
  await sees(page, 'Offline, 1 por sincronizar');
  await page.setOfflineMode(false);
  await click(page, 'Sincronizar agora');
  await sees(page, 'Sincronizado');
});

await step('Livro Web: publica só o escolhido e termina', async () => {
  await go(page, 'livro');
  await fill(page, 'Para quem', 'Tio João');
  await click(page, 'I. Infância', '#main');
  await click(page, 'Publicar para esta pessoa');
  await sees(page, 'Xy7k-segredo');
  assert.deepEqual(api.shares[0].sections, ['cap-1']);
  await click(page, 'Já guardei');
  await click(page, 'Terminar partilha', '#main');
  await click(page, 'Terminar', 'dialog');
  await sees(page, 'terminada');
});

await step('exportar o livro em PDF e ePub', async () => {
  const antes = new Set(await readdir(downloads));
  await go(page, 'biblioteca');
  // A estante abre o livro pela capa (a lista de livros é a do «Todos os livros»).
  await page.waitForSelector('button.capa', { timeout: 15000 });
  await page.evaluate(() => document.querySelector('button.capa').click());
  await sees(page, 'Descarregar PDF');
  await click(page, 'Descarregar PDF');
  await click(page, 'Descarregar ePub');
  await page.waitForFunction(() => document.body.innerText.includes('ePub do livro guardado'), {
    timeout: 15000,
  });
  let novos = [];
  for (let i = 0; i < 20; i += 1) {
    novos = (await readdir(downloads)).filter((f) => !antes.has(f));
    if (novos.some((f) => f.endsWith('.pdf')) && novos.some((f) => f.endsWith('.epub'))) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  const pdf = novos.find((f) => f.endsWith('.pdf'));
  const epub = novos.find((f) => f.endsWith('.epub'));
  assert.ok(pdf, `sem PDF em ${novos.join(', ')}`);
  assert.ok(epub, `sem ePub em ${novos.join(', ')}`);
  const bytesDoPdf = await readFile(join(downloads, pdf));
  assert.equal(bytesDoPdf.subarray(0, 5).toString(), '%PDF-');
  const bytesDoEpub = await readFile(join(downloads, epub));
  assert.equal(bytesDoEpub.subarray(30, 38).toString(), 'mimetype');
});

await step('pergunta da semana: liga em Os meus dados', async () => {
  await go(page, 'dados');
  await sees(page, 'Uma pergunta por semana');
  await click(page, 'Quero receber', '#main');
  await sees(page, 'Segue para');
  assert.equal(api.digest.enabled, true);
});

await step('importar memórias de um texto e revê-las antes de guardar', async () => {
  await go(page, 'importar');
  await sees(page, 'Trazer o conteúdo');
  await page.evaluate(() => {
    const campo = document.querySelector('#main textarea');
    campo.value = 'A casa de adobe tinha um poço ao fundo e a minha mãe à porta. '.repeat(8);
    campo.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click(page, 'Dividir em memórias', '#main');
  // O rascunho mostra o título dentro do campo, não como texto solto.
  const temRascunho = (titulo) =>
    page.waitForFunction(
      (esperado) =>
        [...document.querySelectorAll('#main [name="titulo"]')].some(
          (campo) => campo.value === esperado,
        ),
      { timeout: 20000 },
      titulo,
    );
  await temRascunho('A casa de adobe');
  // Enquanto for rascunho, não aparece na linha do tempo.
  await go(page, 'linha-do-tempo');
  const antes = await page.$eval('#main', (e) => e.innerText);
  assert.ok(!antes.includes('A casa de adobe'), 'o rascunho não pode entrar no livro');
  await go(page, 'importar');
  await temRascunho('A casa de adobe');
  await click(page, 'Guardar no livro');
  await sees(page, 'Não há rascunhos à espera');
  await go(page, 'busca?q=adobe');
  await sees(page, 'A casa de adobe');
});

await step('criar um livro do zero a partir do formulário editorial', async () => {
  await go(page, 'biblioteca');
  await click(page, 'Criar um livro do zero', '#main');
  await sees(page, 'Fora das doze categorias');
  await page.evaluate(() => {
    const preencher = (nome, valor) => {
      const campo = document.querySelector(`#main [name="${nome}"]`);
      campo.value = valor;
      campo.dispatchEvent(new Event('input', { bubbles: true }));
    };
    preencher('titulo', 'Cartas que nunca enviei');
    preencher('tema', 'Cartas a pessoas que já morreram.');
    preencher('publico', 'A minha família');
  });
  await page.evaluate(() => document.querySelector('#main form .btn.primary').click());
  await sees(page, 'Tudo começa em Luanda', 20000);
});

await step('trazer um livro já escrito para a biblioteca', async () => {
  const ficheiro = join(downloads, 'livro-trazido.txt');
  await writeFile(
    ficheiro,
    [
      'Capítulo 1',
      '',
      'A casa era de adobe, com um poço ao fundo.',
      '',
      'Capítulo 2',
      '',
      'Depois fui para Luanda.',
    ].join('\n'),
    'utf8',
  );
  // Voltar a entrar na biblioteca de propósito: o passo anterior deixou-nos num livro.
  await go(page, 'inicio');
  await go(page, 'biblioteca');
  await click(page, 'Trazer um livro já escrito', '#main');
  await sees(page, 'Trazer para a biblioteca');
  await page.evaluate(() => {
    const campo = document.querySelector('#main [name="titulo"]');
    campo.value = 'A vida que já escrevi';
    campo.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await (await page.$('#main input[type=file]')).uploadFile(ficheiro);
  await page.evaluate(() => document.querySelector('#main form .btn.primary').click());
  // A coleção aparece em maiúsculas por CSS; o título é o que confirma o livro.
  await sees(page, 'A vida que já escrevi', 20000);
});

await step('migração da v1 num browser antigo, repetível', async () => {
  const ctx = await browser.createBrowserContext();
  const old = await openPage(ctx);
  await old.goto(`${base}manifest.webmanifest`);
  const v1 = structuredClone(V1);
  v1.profile.passwordHash = createHash('sha256').update('00ffsegredo').digest('hex');
  await old.evaluate(
    async (state, notes) => {
      localStorage.setItem('livroVivo:v1', JSON.stringify(state));
      localStorage.setItem('livroVivo:estudioNotes', JSON.stringify(notes));
      localStorage.setItem('livroVivo:machineId', 'maquina-antiga');
      const db = await new Promise((r) => {
        const q = indexedDB.open('livroVivoAudio', 1);
        q.onupgradeneeded = () => q.result.createObjectStore('audio', { keyPath: 'id' });
        q.onsuccess = () => r(q.result);
      });
      const tx = db.transaction('audio', 'readwrite');
      tx.objectStore('audio').put({ id: 'a_1', blob: new Blob(['som'], { type: 'audio/webm' }) });
      await new Promise((r) => {
        tx.oncomplete = r;
      });
      db.close();
    },
    v1,
    V1_NOTES,
  );
  await old.goto(base);
  await sees(old, 'foram recuperados');
  await fill(old, 'Palavra-passe', 'segredo');
  await click(old, 'Entrar');
  await sees(old, 'O livro da vida de');
  assert.equal(await old.evaluate(() => localStorage.getItem('livroVivo:v1')), null);
  await go(old, 'busca?q=lobito');
  await sees(old, 'A bicicleta azul');
  assert.ok((await dump(old)).includes('pbkdf2-sha256'));
  await old.evaluate((s) => localStorage.setItem('livroVivo:v1', JSON.stringify(s)), v1);
  await old.reload();
  await go(old, 'busca');
  await sees(old, 'Todas as memórias (2)');
  await go(old, 'ethical-will');
  await sees(old, 'sem proteção');
  await fill(old, 'Palavra-passe do envelope', 'quatro palavras boas');
  await fill(old, 'Repete a palavra-passe', 'quatro palavras boas');
  await click(old, 'Selar envelope');
  await sees(old, 'Carta selada');
  assert.ok(!(await dump(old)).includes('Sejam bons'), 'texto da v1 ainda em claro');
  await ctx.close();
});

await step('fluxo principal só com teclado', async () => {
  const ctx = await browser.createBrowserContext();
  const kb = await openPage(ctx);
  await onboard(kb, 'Teclado');
  const tabTo = async (text) => {
    for (let i = 0; i < 80; i += 1) {
      await kb.keyboard.press('Tab');
      const found = await kb.evaluate((t) => {
        const e = document.activeElement;
        const label = e.labels && e.labels[0] ? e.labels[0].textContent : e.textContent;
        return label.trim().startsWith(t);
      }, text);
      if (found) return;
    }
    throw new Error(`o teclado não chega a “${text}”`);
  };
  await tabTo('Contar uma memória');
  await kb.keyboard.press('Enter');
  await kb.waitForSelector('#route-pergunta');
  await tabTo('Título');
  await kb.keyboard.type('Só teclas');
  await tabTo('O que aconteceu');
  await kb.keyboard.type('Funciona.');
  await tabTo('Alegria');
  await kb.keyboard.press('Space');
  await tabTo('Guardar memória');
  await kb.keyboard.press('Enter');
  await kb.waitForSelector('#route-linha-do-tempo');
  await sees(kb, 'Só teclas');
  await ctx.close();
});

await step('sem erros na consola, sem pedidos externos, sem código injetado', async () => {
  const expected = /ERR_INTERNET_DISCONNECTED|status of 40[149]/;
  assert.deepEqual(
    problems.filter((p) => !expected.test(p)),
    [],
  );
  assert.deepEqual(external, []);
  assert.equal(await page.evaluate(() => window.__xss), undefined);
});

await browser.close();
site.close();
apiServer.close();
console.log(failed ? `\n${failed} percursos falharam` : '\nTodos os percursos passaram');
process.exit(failed ? 1 : 0);
