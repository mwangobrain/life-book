/** Cálculos do Estúdio sobre píxeis. Funções puras: ctx.filter não existe em todos os WebViews. */

/**
 * Ajusta brilho, contraste e saturação (100 = sem alteração), no próprio array RGBA.
 * @param {Uint8ClampedArray} data
 */
export function adjustPixels(data, { brightness = 100, contrast = 100, saturation = 100 }) {
  const b = brightness / 100;
  const c = contrast / 100;
  const s = saturation / 100;
  const offset = 127.5 * (1 - c);
  for (let i = 0; i < data.length; i += 4) {
    const red = data[i] * b * c + offset;
    const green = data[i + 1] * b * c + offset;
    const blue = data[i + 2] * b * c + offset;
    const luma = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    data[i] = luma + (red - luma) * s;
    data[i + 1] = luma + (green - luma) * s;
    data[i + 2] = luma + (blue - luma) * s;
  }
  return data;
}

/**
 * Retângulo de recorte e tamanho final a partir de margens e escala em percentagem.
 */
export function cropBox(width, height, { top = 0, right = 0, bottom = 0, left = 0, scale = 100 }) {
  const x = Math.round((width * left) / 100);
  const y = Math.round((height * top) / 100);
  const w = Math.max(1, Math.round(width * (1 - (left + right) / 100)));
  const h = Math.max(1, Math.round(height * (1 - (top + bottom) / 100)));
  return {
    x: Math.min(x, width - 1),
    y: Math.min(y, height - 1),
    w,
    h,
    outW: Math.max(1, Math.round((w * scale) / 100)),
    outH: Math.max(1, Math.round((h * scale) / 100)),
  };
}

/** Dimensões que cabem em `max`, mantendo a proporção. */
export function fitWithin(width, height, max) {
  const k = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}
