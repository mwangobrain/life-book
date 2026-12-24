/** Ilustração determinística: o mesmo texto e o mesmo tom dão sempre a mesma paisagem. */
import { MOOD_PALETTES } from './constants.js';
import { smoothPath } from './chart.js';

/** Texto → inteiro de 32 bits (FNV-1a). */
export function hashText(text) {
  let hash = 0x811c9dc5;
  for (const char of String(text)) {
    hash ^= char.codePointAt(0);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Gerador pseudoaleatório com semente (mulberry32), valores em [0, 1). */
export function seededRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Descreve a cena (sol, colinas, aves) sem tocar no DOM. */
export function composeScene(text, mood, width = 800, height = 500) {
  const palette = MOOD_PALETTES[mood] || MOOD_PALETTES.alegria;
  const rand = seededRandom(hashText(`${mood}|${text}`));
  const hills = [0, 1, 2, 3].map((layer) => {
    const base = height * (0.5 + layer * 0.12);
    const points = Array.from({ length: 6 }, (_, i) => ({
      x: (width / 5) * i,
      y: base + (rand() - 0.5) * height * 0.2,
    }));
    return `${smoothPath(points)} L ${width} ${height} L 0 ${height} Z`;
  });
  return {
    width,
    height,
    palette,
    hills,
    sun: {
      x: width * (0.18 + rand() * 0.64),
      y: height * (0.16 + rand() * 0.2),
      r: 34 + rand() * 40,
    },
    birds: Array.from({ length: 2 + Math.floor(rand() * 5) }, () => ({
      x: width * (0.1 + rand() * 0.8),
      y: height * (0.08 + rand() * 0.26),
      s: 6 + rand() * 9,
    })),
  };
}
