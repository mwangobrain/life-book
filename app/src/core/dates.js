/** Datas, idade, etapa da vida e signo. Funções puras; `now` é sempre injetável. */
import { STAGES } from './constants.js';

/** 'AAAA-MM-DD' como data local (new Date() leria UTC e podia recuar um dia). */
export function parseDay(day) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day || '');
  if (!m) return null;
  const date = new Date(0);
  date.setHours(0, 0, 0, 0);
  date.setFullYear(+m[1], +m[2] - 1, +m[3]);
  return date.getMonth() === +m[2] - 1 && date.getDate() === +m[3] ? date : null;
}

/** Data local de hoje em 'AAAA-MM-DD'. */
export function today(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Idade em anos completos, ou null se a data for inválida ou futura. */
export function ageAt(birthDay, now = new Date()) {
  const birth = parseDay(birthDay);
  if (!birth || birth > now) return null;
  const hadBirthday =
    now.getMonth() > birth.getMonth() ||
    (now.getMonth() === birth.getMonth() && now.getDate() >= birth.getDate());
  return now.getFullYear() - birth.getFullYear() - (hadBirthday ? 0 : 1);
}

/** Etapa da vida correspondente a uma idade. */
export function stageForAge(age) {
  const n = age == null ? 0 : age;
  return [...STAGES].reverse().find((s) => n >= s.from) || STAGES[0];
}

/** Meses como se escrevem no meio de uma frase. */
export const MONTHS = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
];

/** O que se sabe da data de uma memória. */
export const PRECISIONS = Object.freeze(['ano', 'mes', 'dia']);

/**
 * Junta a data em que a memória aconteceu a partir do que o autor sabe.
 * Basta o ano: mês e dia são opcionais e o que falta fica a 01, porque a precisão
 * viaja ao lado e é ela que manda na forma como a data se mostra.
 * @param {{year?: string|number, month?: string|number, day?: string|number}} partes
 * @returns {{day: string, precision: 'ano'|'mes'|'dia'}|null} null quando não há ano válido ou a data não existe
 */
export function partialDay({ year, month, day } = {}) {
  const texto = (v) => String(v == null ? '' : v).trim();
  if (!texto(year)) return null;
  const y = Number(texto(year));
  const m = texto(month) ? Number(texto(month)) : 0;
  const d = texto(day) ? Number(texto(day)) : 0;
  if (!Number.isInteger(y) || y < 1900 || y > 9999) return null;
  if (texto(month) && (!Number.isInteger(m) || m < 1 || m > 12)) return null;
  if (texto(day) && (!Number.isInteger(d) || d < 1 || d > 31)) return null;
  const iso = `${String(y).padStart(4, '0')}-${String(m || 1).padStart(2, '0')}-${String(d || 1).padStart(2, '0')}`;
  if (!parseDay(iso)) return null;
  return { day: iso, precision: d ? 'dia' : m ? 'mes' : 'ano' };
}

/**
 * Data com a precisão que se conhece: '1962', 'março de 1962' ou '3 de março de 1962'.
 * Nunca inventa o que não se sabe: sem dia, o dia não aparece.
 */
export function formatPartial(day, precision = 'dia') {
  const date = parseDay(day);
  if (!date) return '';
  const year = date.getFullYear();
  if (precision === 'ano') return String(year);
  if (precision === 'mes') return `${MONTHS[date.getMonth()]} de ${year}`;
  return `${date.getDate()} de ${MONTHS[date.getMonth()]} de ${year}`;
}

const LONG = new Intl.DateTimeFormat('pt-PT', { day: 'numeric', month: 'long', year: 'numeric' });
const DATETIME = new Intl.DateTimeFormat('pt-PT', { dateStyle: 'medium', timeStyle: 'short' });

/** Aceita 'AAAA-MM-DD' ou ISO completo; devolve '' quando não há data válida. */
export function formatDate(value) {
  const date = parseDay(value) || (value ? new Date(value) : null);
  return date && !Number.isNaN(date.getTime()) ? LONG.format(date) : '';
}

export function formatDateTime(value) {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? DATETIME.format(date) : '';
}

/** Segundos → 'm:ss' */
export function formatDuration(seconds) {
  const s = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** [nome, símbolo, mês e dia em que começa] */
const ZODIAC = [
  ['Capricórnio', '♑', 101],
  ['Aquário', '♒', 120],
  ['Peixes', '♓', 219],
  ['Carneiro', '♈', 321],
  ['Touro', '♉', 420],
  ['Gémeos', '♊', 521],
  ['Caranguejo', '♋', 621],
  ['Leão', '♌', 723],
  ['Virgem', '♍', 823],
  ['Balança', '♎', 923],
  ['Escorpião', '♏', 1023],
  ['Sagitário', '♐', 1122],
  ['Capricórnio', '♑', 1222],
];

/** Signo solar pela data de nascimento. */
export function zodiacFor(birthDay) {
  const date = parseDay(birthDay);
  if (!date) return null;
  const key = (date.getMonth() + 1) * 100 + date.getDate();
  const [name, symbol] = [...ZODIAC].reverse().find((z) => key >= z[2]);
  return { name, symbol };
}
