/**
 * Service worker: guarda só os ficheiros da aplicação.
 * Nunca guarda dados do utilizador nem respostas da API.
 * Ficheiro gerado por `npm run build` a partir de scripts/sw.template.js.
 */
const VERSION = 'bc2f4f51cc39';
const PREFIX = 'livro-vivo-shell-';
const CACHE = PREFIX + VERSION;
const SHELL = [
  "./",
  "assets/css/app.css",
  "assets/css/carta.css",
  "assets/css/colab.css",
  "assets/css/print.css",
  "assets/css/tokens.css",
  "assets/icons/icon-192.png",
  "assets/icons/icon-512.png",
  "index.html",
  "manifest.webmanifest",
  "src/config.js",
  "src/core/backup.js",
  "src/core/biblioteca.js",
  "src/core/blob-crypto.js",
  "src/core/book.js",
  "src/core/chart.js",
  "src/core/collab.js",
  "src/core/constants.js",
  "src/core/conversa.js",
  "src/core/crypto.js",
  "src/core/dates.js",
  "src/core/export-book.js",
  "src/core/family.js",
  "src/core/illustration.js",
  "src/core/image.js",
  "src/core/leitura.js",
  "src/core/licence.js",
  "src/core/memories.js",
  "src/core/merge.js",
  "src/core/migrate-v1.js",
  "src/core/router.js",
  "src/core/schema.js",
  "src/core/seals.js",
  "src/core/text.js",
  "src/core/vida.js",
  "src/features/admin.js",
  "src/features/audio.js",
  "src/features/auth.js",
  "src/features/bens.js",
  "src/features/biblioteca.js",
  "src/features/busca.js",
  "src/features/colaboracao-distante.js",
  "src/features/colaboracao.js",
  "src/features/conversa.js",
  "src/features/dados.js",
  "src/features/estudio.js",
  "src/features/ethical-will.js",
  "src/features/importar.js",
  "src/features/inicio.js",
  "src/features/licenca.js",
  "src/features/linha-do-tempo.js",
  "src/features/livro-web.js",
  "src/features/livro.js",
  "src/features/mapa.js",
  "src/features/pergunta.js",
  "src/features/pessoas.js",
  "src/features/vida-digital.js",
  "src/features/vida-fontes.js",
  "src/features/videos.js",
  "src/main.js",
  "src/services/api.js",
  "src/services/blob-sync.js",
  "src/services/licence.js",
  "src/services/platform.js",
  "src/services/sync.js",
  "src/storage/db.js",
  "src/storage/import-v1.js",
  "src/storage/prefs.js",
  "src/storage/repository.js",
  "src/ui/components.js",
  "src/ui/dom.js",
  "src/ui/feedback.js",
  "src/ui/forms.js",
  "src/ui/images.js",
  "src/ui/memory-cover.js",
  "src/ui/seguimento.js",
  "src/ui/shell.js",
  "src/ui/voz.js"
];
const SHELL_URLS = new Set(SHELL.map((path) => new URL(path, self.registration.scope).href));

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL.map((path) => new Request(path, { cache: 'reload' })))),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

// A versão nova só entra quando o utilizador aceita: evita misturar ficheiros de duas versões.
self.addEventListener('message', (event) => {
  if (event.data === 'activate') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  url.search = '';
  url.hash = '';
  if (!SHELL_URLS.has(url.href)) return;
  event.respondWith(
    caches
      .open(CACHE)
      .then((cache) => cache.match(url.href))
      .then((cached) => cached || fetch(request)),
  );
});
