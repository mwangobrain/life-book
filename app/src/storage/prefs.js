/** Preferências de interface e sessão. Nunca contêm dados do utilizador. */
const LAST_ROUTE = 'livroVivo:lastRoute';
const SESSION = 'livroVivo:session';

/** O armazenamento pode estar bloqueado pelo browser: a aplicação continua sem ele. */
function attempt(fn) {
  try {
    return fn();
  } catch {
    return null;
  }
}

export const loadLastRoute = () => attempt(() => localStorage.getItem(LAST_ROUTE));
export const saveLastRoute = (route) => attempt(() => localStorage.setItem(LAST_ROUTE, route));

/** Id do perfil com sessão aberta nesta janela. */
export const sessionProfile = () => attempt(() => sessionStorage.getItem(SESSION));
export const saveSession = (profileId) => attempt(() => sessionStorage.setItem(SESSION, profileId));
export const clearSession = () => attempt(() => sessionStorage.removeItem(SESSION));
