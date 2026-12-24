/** Texto, identificadores e pesquisa. Funções puras. */
import { STAGES, EMOTIONS } from './constants.js';

/** Identificador único com prefixo, por exemplo `m_3f2a…`. */
export function uid(prefix) {
  return `${prefix}_${toHex(crypto.getRandomValues(new Uint8Array(10)))}`;
}

/** @param {Uint8Array} bytes */
export function toHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Minúsculas, sem acentos e com espaços simples: a forma usada para comparar. */
export function normalize(value) {
  return String(value == null ? '' : value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** "mãe, pai" → ['mãe', 'pai'] */
export function splitList(value) {
  return String(value || '')
    .split(/[,;\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** `needle` aparece em `haystack` como palavra inteira, ignorando acentos? */
export function mentions(haystack, needle) {
  const n = normalize(needle);
  if (!n) return false;
  const escaped = n.replace(/[.*+?^${}()|[\]\\]/g, (c) => `\\${c}`);
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, 'u').test(
    normalize(haystack),
  );
}

/** Corta em `max` caracteres, na última palavra inteira. */
export function excerpt(text, max = 160) {
  const clean = String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${cut.slice(0, space > max / 2 ? space : max)}…`;
}

/** plural(1, 'memória', 'memórias') → '1 memória' */
export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** Junta com vírgulas e "e": ['a','b','c'] → 'a, b e c' */
export function joinList(items) {
  if (items.length < 2) return items.join('');
  return `${items.slice(0, -1).join(', ')} e ${items[items.length - 1]}`;
}

/**
 * Procura em título, narrativa, pessoas, lugar, bens, etapa e emoções.
 * Todas as palavras escritas têm de aparecer. As memórias mais recentes vêm primeiro.
 */
export function searchMemories(memories, query) {
  const words = normalize(query).split(' ').filter(Boolean);
  if (!words.length) return [];
  return memories
    .filter((m) => {
      const stage = STAGES.find((s) => s.id === m.stage);
      const emotions = (m.emotions || []).map((id) => {
        const e = EMOTIONS.find((x) => x.id === id);
        return e ? e.name : id;
      });
      const hay = normalize(
        [m.title, m.narrative, m.people, m.place, m.bens, stage && stage.name, ...emotions].join(
          ' ',
        ),
      );
      return words.every((w) => hay.includes(w));
    })
    .sort(byDateDesc);
}

/** Ordena registos com `date` ISO, do mais recente para o mais antigo. */
export const byDateDesc = (a, b) => String(b.date).localeCompare(String(a.date));
