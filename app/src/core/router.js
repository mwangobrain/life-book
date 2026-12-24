/** Rotas por hash. As funções de leitura são puras; só `navigate` toca em location. */
import { ROUTES } from './constants.js';

export const isKnownRoute = (route) => ROUTES.some((r) => r.id === route);

/** '#busca?q=mar' → { route: 'busca', params }. Rotas desconhecidas dão 'inicio'. */
export function parseHash(hash) {
  const [route, query = ''] = String(hash || '')
    .replace(/^#/, '')
    .split(/\?(.*)/s);
  return {
    route: isKnownRoute(route.trim()) ? route.trim() : 'inicio',
    params: new URLSearchParams(query),
  };
}

export function hashFor(route, params = {}) {
  const query = new URLSearchParams(params).toString();
  return `#${isKnownRoute(route) ? route : 'inicio'}${query ? `?${query}` : ''}`;
}

/** Vai para uma rota. Se já lá estiver, provoca nova renderização. */
export function navigate(route, params) {
  const target = hashFor(route, params);
  if (location.hash === target) dispatchEvent(new HashChangeEvent('hashchange'));
  else location.hash = target;
}
