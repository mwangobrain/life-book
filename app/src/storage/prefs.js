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

/**
 * Id do perfil com sessão aberta neste dispositivo. Fica guardado até ao «Sair»:
 * a palavra-passe só é pedida quando o livro é aberto num dispositivo novo.
 * (Até 27/12/2026 vivia em sessionStorage e cada separador novo pedia-a outra vez.)
 */
export const sessionProfile = () => attempt(() => localStorage.getItem(SESSION));
export const saveSession = (profileId) => attempt(() => localStorage.setItem(SESSION, profileId));
export const clearSession = () => attempt(() => localStorage.removeItem(SESSION));
