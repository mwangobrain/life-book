/** Moldura da aplicação: índice lateral, página e troca de rotas. */
import { h } from './dom.js';
import { notice, toast } from './feedback.js';
import { ROUTES } from '../core/constants.js';
import { hashFor, parseHash } from '../core/router.js';
import { saveLastRoute } from '../storage/prefs.js';
import { syncLabel } from '../features/dados.js';

const POLL_MS = 5 * 60 * 1000;

/**
 * Mostra a aplicação para o perfil aberto.
 * @param {{repo: object, sync: object, profileId: string, views: Record<string, Function>, logout: () => void}} app
 * @returns {{destroy: () => void}}
 */
export function mountShell(root, app) {
  const { repo, sync, blobsSync, profileId, views, logout } = app;
  const drafts = new Map();
  let leave = [];
  let turn = 0;

  const main = h('main', { id: 'main', tabindex: '-1' });
  const links = new Map(
    ROUTES.map((r) => [r.id, h('a', { href: hashFor(r.id), 'data-route': r.id }, r.label)]),
  );
  const status = h('p.sync-status', { role: 'status' });
  const toggle = h(
    'button.btn.menu',
    { type: 'button', 'aria-expanded': 'false', 'aria-controls': 'index', onclick: () => open() },
    'Índice',
  );
  const open = (force) => {
    const next = force === undefined ? toggle.getAttribute('aria-expanded') !== 'true' : force;
    toggle.setAttribute('aria-expanded', String(next));
    sidebar.classList.toggle('open', next);
  };
  const group = (name, label) => [
    label && h('h2', {}, label),
    h(
      'ul',
      {},
      ROUTES.filter((r) => r.group === name).map((r) => h('li', {}, links.get(r.id))),
    ),
  ];
  const sidebar = h(
    'header.sidebar',
    {
      onkeydown: (e) => {
        if (e.key === 'Escape' && sidebar.classList.contains('open')) {
          open(false);
          toggle.focus();
        }
      },
    },
    h('div.brand', {}, h('a.wordmark', { href: hashFor('inicio') }, 'O Livro Vivo'), toggle),
    h(
      'nav',
      { id: 'index', 'aria-label': 'Índice' },
      group('livro'),
      group('arquivo', 'Arquivo'),
      group('conta', 'Conta'),
      h(
        'div.session',
        {},
        status,
        h('button.btn.small', { type: 'button', onclick: logout }, 'Sair'),
      ),
    ),
  );

  const showStatus = () => {
    status.textContent = syncLabel(sync, repo.pendingCount());
  };

  function cleanUp() {
    leave.forEach((fn) => fn());
    leave = [];
  }

  async function show() {
    turn += 1;
    const mine = turn;
    cleanUp();
    const { route, params } = parseHash(location.hash);
    const mineLeave = [];
    leave = mineLeave;
    let page;
    try {
      const ctx = { repo, sync, blobsSync, profileId, drafts, onLeave: (fn) => mineLeave.push(fn) };
      page = await views[route](ctx, params);
    } catch (error) {
      page = h(
        'div',
        {},
        h('h1', { tabindex: '-1' }, 'Esta página não abriu'),
        h('p', {}, `${error.message} Os teus dados continuam guardados.`),
      );
    }
    if (mine !== turn) {
      // O utilizador já foi para outra página enquanto esta carregava.
      mineLeave.forEach((fn) => fn());
      return;
    }
    main.replaceChildren(h('div.page', { id: `route-${route}` }, page));
    links.forEach((link, id) => {
      if (id === route) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    const heading = main.querySelector('h1');
    document.title = `${ROUTES.find((r) => r.id === route).label} | O Livro Vivo`;
    saveLastRoute(route);
    open(false);
    scrollTo(0, 0);
    if (heading) heading.focus({ preventScroll: true });
  }

  const unsubscribe = [
    sync.subscribe(showStatus),
    repo.subscribe((origin) => {
      showStatus();
      if (origin === 'local') sync.soon();
    }),
  ];
  const onOnline = () => sync.now();
  // Ao voltar à janela, e de vez em quando, traz o que mudou noutros dispositivos.
  const onVisible = () => {
    if (!document.hidden) sync.now();
  };
  const poll = setInterval(onVisible, POLL_MS);
  document.addEventListener('visibilitychange', onVisible);
  addEventListener('hashchange', show);
  addEventListener('online', onOnline);
  addEventListener('offline', onOnline);

  root.replaceChildren(
    h(
      'a.skip',
      { href: '#main', onclick: (e) => (e.preventDefault(), main.focus()) },
      'Saltar para o conteúdo',
    ),
    h('div.layout', {}, sidebar, main),
  );
  showStatus();
  show();

  return {
    destroy() {
      turn += 1;
      cleanUp();
      drafts.clear();
      unsubscribe.forEach((fn) => fn());
      clearInterval(poll);
      document.removeEventListener('visibilitychange', onVisible);
      removeEventListener('hashchange', show);
      removeEventListener('online', onOnline);
      removeEventListener('offline', onOnline);
      root.replaceChildren();
    },
  };
}

/** Avisa que há uma versão nova pronta. */
export const offerUpdate = (activate) =>
  notice('Há uma versão nova do Livro Vivo.', 'Atualizar agora', activate);

export { toast };
