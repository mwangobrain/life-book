/** Ferramentas determinísticas do livro: o mesmo texto dá sempre o mesmo resultado. */

/** Texto → inteiro de 32 bits (FNV-1a). */
export function hashText(text) {
  let hash = 0x811c9dc5;
  for (const char of String(text)) {
    hash ^= char.codePointAt(0);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}
