// Verificação de base64 sem expressões regulares: um padrão como `{8,}` sobre 15 MB
// rebenta a pilha do V8 e a rota responde 500. Um ciclo simples nunca rebenta.
const PERMITIDOS = (() => {
  const tabela = new Uint8Array(128);
  const letras = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';
  for (const ch of letras) tabela[ch.charCodeAt(0)] = 1;
  return tabela;
})();

/**
 * @param {any} valor
 * @param {{max?: number, min?: number}} [limites]
 * @returns {boolean}
 */
export function ehBase64(valor, { max = 64 * 1024 * 1024, min = 0 } = {}) {
  if (typeof valor !== 'string') return false;
  if (valor.length < Math.max(1, min) || valor.length > max) return false;
  for (let i = 0; i < valor.length; i += 1) {
    const codigo = valor.charCodeAt(i);
    if (codigo >= 128 || PERMITIDOS[codigo] !== 1) return false;
  }
  return true;
}
