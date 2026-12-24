/** Fotografias: leitura, redução e apresentação. */
import { h } from './dom.js';
import { fitWithin } from '../core/image.js';

/** Lê um ficheiro de imagem para um canvas, já com a orientação certa. */
export async function fileToCanvas(file, max = 2400) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const size = fitWithin(image.naturalWidth, image.naturalHeight, max);
    const canvas = h('canvas', size);
    canvas.getContext('2d').drawImage(image, 0, 0, size.width, size.height);
    return canvas;
  } catch {
    throw new Error('Não foi possível abrir esta imagem. Experimenta um ficheiro JPG ou PNG.');
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** @returns {Promise<Blob>} */
export const canvasToBlob = (canvas, type = 'image/png', quality = undefined) =>
  new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Não foi possível criar a imagem.'))),
      type,
      quality,
    );
  });

/** Fotografia pronta a guardar: no máximo 1600 px, em JPEG. Sem ficheiro, devolve null. */
export async function photoFrom(file) {
  if (!file || !file.size) return null;
  return canvasToBlob(await fileToCanvas(file, 1600), 'image/jpeg', 0.86);
}

/** Imagem guardada no dispositivo. Se o ficheiro não estiver cá, diz isso. */
export function storedImage(ctx, blobId, alt) {
  const frame = h('figure.photo');
  if (!blobId) return null;
  ctx.repo.blob(blobId).then((blob) => {
    if (!blob) {
      frame.append(h('p.hint', {}, 'A fotografia está guardada noutro dispositivo.'));
      return;
    }
    const url = URL.createObjectURL(blob);
    const release = () => URL.revokeObjectURL(url);
    frame.append(h('img', { src: url, alt, onload: release, onerror: release }));
  });
  return frame;
}
