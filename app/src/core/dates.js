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
