/** Geometria do gráfico do Mapa Emocional. Funções puras, sem DOM. */

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const r = (n) => Math.round(n * 100) / 100;

/**
 * Curva suave (Catmull-Rom convertida em Bézier cúbica) que nunca sai de [minY, maxY].
 * @param {{x:number,y:number}[]} points
 */
export function smoothPath(points, minY = -Infinity, maxY = Infinity) {
  if (!points.length) return '';
  let d = `M ${r(points[0].x)} ${r(points[0].y)}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p1 = points[i];
    const p2 = points[i + 1];
    const p0 = points[i - 1] || p1;
    const p3 = points[i + 2] || p2;
    const c1y = clamp(p1.y + (p2.y - p0.y) / 6, minY, maxY);
    const c2y = clamp(p2.y - (p3.y - p1.y) / 6, minY, maxY);
    d += ` C ${r(p1.x + (p2.x - p0.x) / 6)} ${r(c1y)}, ${r(p2.x - (p3.x - p1.x) / 6)} ${r(c2y)}, ${r(p2.x)} ${r(p2.y)}`;
  }
  return d;
}

/**
 * Coloca cada etapa no gráfico. Etapas sem emoções ficam com `y: null`.
 * @param {{score:number|null}[]} scores
 */
export function layoutChart(scores, box) {
  const { width, height, left, right, top, bottom } = box;
  const step = (width - left - right) / Math.max(1, scores.length - 1);
  const plot = height - top - bottom;
  const yFor = (score) => top + ((1 - score) / 2) * plot;
  const slots = scores.map((s, i) => ({
    ...s,
    x: left + i * step,
    y: s.score == null ? null : yFor(s.score),
  }));
  const drawn = slots.filter((s) => s.y != null);
  const line = smoothPath(drawn, top, height - bottom);
  const base = height - bottom;
  const area =
    drawn.length > 1
      ? `${line} L ${r(drawn[drawn.length - 1].x)} ${base} L ${r(drawn[0].x)} ${base} Z`
      : '';
  return { slots, line: drawn.length > 1 ? line : '', area, yFor };
}
