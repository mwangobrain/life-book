import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import puppeteer from 'puppeteer-core';
import { serve } from './scripts/serve.mjs';

const email = `e2e-colab-${Date.now()}@exemplo.ao`;
const senha = 'segredo-forte-123';
const reg = await fetch('https://livro-vivo-api.onrender.com/api/v1/auth/register', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email, password: senha, displayName: 'Miguel Diogo Evaristo' }),
});
console.log('registo:', reg.status);

const site = await serve(8099);
const base = 'http://127.0.0.1:8099/';
const dir = await mkdtemp(join(tmpdir(), 'colab-'));
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome-stable', args: ['--no-sandbox', `--user-data-dir=${dir}`] });
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 1000 });
const problemas = [];
page.on('pageerror', (e) => problemas.push('pageerror: ' + e.message));
page.on('console', (m) => m.type() === 'error' && problemas.push('console: ' + m.text()));

await page.goto(base, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('form [name=fullName], form [name=name]');
if (await page.$('input[name=fullName]')) {
  await page.type('input[name=fullName]', 'Miguel Diogo Evaristo');
  await page.$eval('input[name=birthDate]', (el) => { el.value = '1948-03-12'; el.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.type('input[name=password]', 'segredo-da-conta-123');
  await page.type('input[name=password2]', 'segredo-da-conta-123');
  await page.click('button[type=submit]');
} else {
  await page.$eval('[name=name]', (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, 'Miguel Diogo Evaristo');
  await page.type('[name=password]', 'segredo-da-conta-123');
  await page.$eval('form', (f) => f.requestSubmit());
}
await page.waitForFunction(() => document.querySelector('.sidebar'), { timeout: 25000 });

// Ligar a conta ao servidor de produção.
await page.goto(base + '#dados', { waitUntil: 'domcontentloaded' });
await page.waitForSelector('[name=server]', { timeout: 20000 });
await page.$eval('[name=server]', (el) => (el.value = 'https://livro-vivo-api.onrender.com'));
await page.type('[name=email]', email);
await page.evaluate((valor) => {
  const form = document.querySelector('[name=server]').closest('form');
  form.querySelector('[name=password]').value = valor;
  form.querySelector('[name=passphrase]').value = 'frase-de-sincronizacao-longa';
}, senha);
await page.evaluate(() => document.querySelector('[name=server]').closest('form').requestSubmit());
await page.waitForFunction(() => /Conta .*@/.test(document.body.textContent), { timeout: 45000 });
console.log('conta ligada');

// Criar o link de colaboração.
await page.goto(base + '#colaboracao', { waitUntil: 'domcontentloaded' });
await page.waitForSelector('form button[type=submit]', { timeout: 20000 });
await new Promise((r) => setTimeout(r, 1200));
await page.evaluate(() => {
  const select = document.querySelector('[name=stage]');
  if (select) { select.value = 'infantil'; select.dispatchEvent(new Event('change', { bubbles: true })); }
});
await page.$eval('[name=question]', (el) => { el.value = 'Qual é a primeira coisa de que te lembras?'; el.dispatchEvent(new Event('input', { bubbles: true })); });
await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Criar link').click());
await page.waitForSelector('.link-caixa input', { timeout: 20000 });
const url = await page.$eval('.link-caixa input', (el) => el.value);
const token = url.split('t=')[1];
const urlPublico = `${base}colab.html?t=${token}&api=https://livro-vivo-api.onrender.com`;
console.log('link público local:', urlPublico);

// Página pública, num browser à parte (sem a cache da app).
const dirPublico = await mkdtemp(join(tmpdir(), 'colab-pub-'));
const browserPublico = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome-stable', args: ['--no-sandbox', `--user-data-dir=${dirPublico}`] });
const publico = await browserPublico.newPage();
await publico.setViewport({ width: 900, height: 1100 });
publico.on('pageerror', (e) => problemas.push('público pageerror: ' + e.message));
await publico.goto(urlPublico, { waitUntil: 'domcontentloaded' });
await new Promise((r) => setTimeout(r, 3000));
console.log('público diz:', (await publico.evaluate(() => document.body.textContent)).replace(/\s+/g, ' ').slice(0, 240));
await publico.waitForSelector('form.formulario', { timeout: 25000 });
console.log('título público:', await publico.$eval('h1', (n) => n.textContent));
await publico.type('[name=autor]', 'Tia Amélia');
await publico.type('[name=email]', 'amelia@exemplo.ao');
await publico.type('[name=titulo]', 'A tarde do poço');
await publico.type('[name=memoria]', 'Estávamos os três no quintal quando a água subiu. O meu irmão puxou-me pela corda do balde e nunca contou a ninguém.');
const foto = await publico.$('input[type=file]');
await foto.uploadFile('/tmp/opencode/foto-poco.jpg');
await new Promise((r) => setTimeout(r, 900));
await publico.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Enviar')).click());
await publico.waitForFunction(() => /Obrigado/.test(document.body.textContent), { timeout: 30000 });
console.log('enviado:', await publico.$eval('h1', (n) => n.textContent));
await publico.screenshot({ path: '/tmp/opencode/colab-publico.png', fullPage: true });

// Convite a outra pessoa a partir da página pública.
await publico.evaluate(() => {
  const campos = [...document.querySelectorAll('form')].pop();
  campos.querySelector('[name=convidador]').value = 'Tia Amélia';
  campos.querySelector('[name=emails]').value = 'primo@exemplo.ao';
  campos.querySelector('[name=mensagem]').value = 'Lembras-te do verão no Lubango?';
});
await publico.evaluate(() => [...document.querySelectorAll('form')].pop().querySelector('button[type=submit]').click());
await new Promise((r) => setTimeout(r, 3000));
console.log('convite:', await publico.evaluate(() => {
  const ultimo = [...document.querySelectorAll('form')].pop();
  return ultimo.querySelector('.dica') ? ultimo.querySelector('.dica').textContent : 'sem resposta';
}));

// Voltar à app: aprovar a memória (passar por outra rota para a página voltar a montar).
await page.goto(base + '#inicio', { waitUntil: 'domcontentloaded' });
await new Promise((r) => setTimeout(r, 600));
await page.goto(base + '#colaboracao', { waitUntil: 'domcontentloaded' });
await new Promise((r) => setTimeout(r, 2500));
const painel = await page.evaluate(() => {
  const main = document.querySelector('#main') || document.body;
  return main.textContent.replace(/\s+/g, ' ');
});
console.log('painel:', painel);
const chegou = painel.includes('A tarde do poço');
const trecho = painel.indexOf('Chegaram por link');
console.log('leitura de chegadas:', trecho >= 0 ? painel.slice(trecho, trecho + 300) : 'secção ausente');
console.log('à espera na app?', chegou);
await page.evaluate(() => {
  const alvo = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Aprovar');
  if (alvo) alvo.click();
});
await new Promise((r) => setTimeout(r, 5000));
console.log('depois de aprovar:', await page.evaluate(() => {
  const toast = document.querySelector('#toasts');
  return {
    toast: toast ? toast.textContent.trim() : '',
    pendentes: document.body.textContent.includes('A tarde do poço'),
  };
}));
await page.screenshot({ path: '/tmp/opencode/colab-aprovado.png', fullPage: false });

// A memória entrou no livro?
await page.goto(base + '#busca', { waitUntil: 'domcontentloaded' });
await new Promise((r) => setTimeout(r, 1500));
console.log('no livro?', await page.evaluate(() => document.body.textContent.includes('A tarde do poço')));
console.log('problemas:', problemas.length ? problemas.slice(0, 4) : 'nenhum');
await browserPublico.close();
await browser.close();
site.close();
