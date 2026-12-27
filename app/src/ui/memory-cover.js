/**
 * A capa de uma memória — a mesma peça na linha do tempo e na busca.
 *
 * Tem a cor da etapa, a fotografia do acervo (ou o fotograma do vídeo) quando existe e,
 * sem imagem, a inicial do título ao fundo. A fotografia vem de um blob e entra depois
 * da pintura: quem pinta chama `loadCoverPhotos` e liberta os endereços ao sair.
 */
import { h } from './dom.js';
import { hashFor } from '../core/router.js';
import { quandoAconteceu } from '../core/memories.js';

/** Primeira letra do título, para a capa desenhada. */
export function inicial(titulo) {
  const letra = String(titulo || '')
    .trim()
    .charAt(0);
  return letra ? letra.toUpperCase() : '·';
}

/** O que se escreve em baixo na capa: a data em que aconteceu, ou o ano em que foi escrita. */
export function dataDaCapa(memoria) {
  const acontecida = quandoAconteceu(memoria);
  if (acontecida) return acontecida;
  const ano = String(memoria.date || '').slice(0, 4);
  return ano ? `escrita em ${ano}` : 'sem data';
}

/** A fotografia desta memória: a do acervo, ou o fotograma do vídeo de onde veio. */
export function fotogramaDa(repo, memoria) {
  if (memoria.imageId) return memoria.imageId;
  if (!memoria.videoId) return '';
  const video = repo.all('videos').find((v) => v.id === memoria.videoId);
  return (video && video.posterId) || '';
}

/**
 * A capa, pronta a entrar numa prateleira.
 * @param {object} memoria memória do livro
 * @param {{etapa?: {name: string}, repo?: object}} [opcoes]
 */
export function memoryCover(memoria, { etapa, repo } = {}) {
  const imagemId = repo ? fotogramaDa(repo, memoria) : memoria.imageId || '';
  return h(
    'a.capa-memoria',
    {
      href: hashFor('busca', { memoria: memoria.id }),
      'data-etapa': memoria.stage,
      'aria-label': `Abrir a memória “${memoria.title}”`,
    },
    imagemId &&
      h('span.capa-memoria__imagem', {
        'data-imagem': imagemId,
        'data-alt': `Fotografia de “${memoria.title}”`,
      }),
    h('span.capa-memoria__letra', { 'aria-hidden': 'true' }, inicial(memoria.title)),
    h('span.capa-memoria__etapa', {}, etapa ? etapa.name : ''),
    h('span.capa-memoria__titulo', {}, memoria.title),
    h(
      'span.capa-memoria__pe',
      {},
      h('span.capa-memoria__data', {}, dataDaCapa(memoria)),
      memoria.source === 'colaboracao' && h('span.capa-memoria__marca', {}, 'De um colaborador'),
    ),
  );
}

/**
 * Preenche as fotografias das capas já pintadas. Cada endereço criado fica em `urls`
 * para quem pintou o libertar quando o ecrã mudar.
 */
export function loadCoverPhotos(ctx, area, urls = []) {
  if (!ctx.repo.blob) return;
  [...area.querySelectorAll('[data-imagem]')].forEach((no) => {
    const id = no.dataset.imagem;
    Promise.resolve(ctx.repo.blob(id))
      .then((blob) => {
        if (!blob) return undefined;
        const url = URL.createObjectURL(blob);
        urls.push(url);
        const capa = no.closest('.capa-memoria');
        no.append(h('img', { src: url, alt: no.dataset.alt || 'Fotografia da memória' }));
        if (capa) capa.classList.add('capa-memoria--foto');
        return undefined;
      })
      .catch(() => {
        /* sem a fotografia deste lado: a capa desenhada fica */
      });
  });
}
