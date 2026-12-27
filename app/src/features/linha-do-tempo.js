/**
 * Linha do tempo: cada etapa da vida na sua prateleira, cada memória na sua capa.
 *
 * A ideia é a mesma da Biblioteca: uma prateleira de madeira, capas com a cor da etapa,
 * o título a mandar e a data a assinar em baixo. A capa é tirada da própria memória —
 * a fotografia do acervo (ou o fotograma do vídeo) quando existe; sem ela, uma capa
 * desenhada com a inicial do título ao fundo, sem custo e sem rede.
 */
import { h } from '../ui/dom.js';
import { pageHead, linkButton } from '../ui/components.js';
import { STAGES } from '../core/constants.js';
import { memoriesForStage, emotionCounts, quandoAconteceu } from '../core/memories.js';
import { ageAt, stageForAge } from '../core/dates.js';
import { joinList, plural } from '../core/text.js';
import { hashFor } from '../core/router.js';

/** Capas por prateleira: o resto fica a um clique, para a página não pesar. */
const POR_PRATELEIRA = 15;

/** Primeira letra do título, para a capa desenhada. */
function inicial(titulo) {
  const letra = String(titulo || '')
    .trim()
    .charAt(0);
  return letra ? letra.toUpperCase() : '·';
}

/** O que se escreve em baixo na capa: a data em que aconteceu, ou o ano em que foi escrita. */
function dataDaCapa(memoria) {
  const acontecida = quandoAconteceu(memoria);
  if (acontecida) return acontecida;
  const ano = String(memoria.date || '').slice(0, 4);
  return ano ? `escrita em ${ano}` : 'sem data';
}

export function render(ctx) {
  const perfil = ctx.repo.profile() || {};
  const idade = ageAt(perfil.birthDate);
  // Sem data de nascimento não há "estás aqui": nenhuma etapa é a dele.
  const atual = idade == null ? null : stageForAge(idade);
  const area = h('div.linha-vida');
  /** Endereços de imagem a libertar quando a página ou a pintura mudar. */
  let urls = [];

  const esquecerImagens = () => {
    urls.forEach((url) => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        /* já libertado */
      }
    });
    urls = [];
  };

  /** Onde está a fotografia desta memória: a do acervo, ou o fotograma do vídeo. */
  function fotogramaDa(memoria) {
    if (memoria.imageId) return memoria.imageId;
    if (!memoria.videoId) return '';
    const video = ctx.repo.all('videos').find((v) => v.id === memoria.videoId);
    return (video && video.posterId) || '';
  }

  /**
   * Uma capa: fotografia quando há, senão o desenho da etapa com a inicial ao fundo.
   * A fotografia entra depois da pintura, porque vem de um blob.
   */
  function capaDaMemoria(memoria, etapa) {
    const imagemId = fotogramaDa(memoria);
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
      h('span.capa-memoria__etapa', {}, etapa.name),
      h('span.capa-memoria__titulo', {}, memoria.title),
      h(
        'span.capa-memoria__pe',
        {},
        h('span.capa-memoria__data', {}, dataDaCapa(memoria)),
        memoria.source === 'colaboracao' && h('span.capa-memoria__marca', {}, 'De um colaborador'),
      ),
    );
  }

  /** Uma prateleira por etapa: o título, o que já se sabe dela e as capas. */
  function prateleira(etapa, memorias) {
    const visiveis = memorias.slice(0, POR_PRATELEIRA);
    const restantes = memorias.length - visiveis.length;
    const emocoes = emotionCounts(memorias).slice(0, 3);
    return h(
      'section.prateleira-vida',
      { 'data-etapa': etapa.id },
      h('h2', {}, h('span', {}, etapa.name), h('span.prateleira-vida__anos', {}, etapa.range)),
      h(
        'p.meta',
        {},
        h('span', {}, plural(memorias.length, 'memória', 'memórias')),
        etapa === atual && h('strong.badge.estou-aqui', {}, 'Estás aqui'),
        emocoes.length > 0 &&
          h('span', {}, `Sobretudo ${joinList(emocoes.map((e) => e.name.toLowerCase()))}.`),
      ),
      memorias.length > 0
        ? h(
            'div.estante.estante--memorias',
            {},
            h(
              'ul.estante__prateleira',
              {},
              visiveis.map((memoria) =>
                h(
                  'li.estante-livro.estante-memoria',
                  {},
                  capaDaMemoria(memoria, etapa),
                  h('span.estante-livro__tabua', { 'aria-hidden': 'true' }),
                ),
              ),
            ),
          )
        : h(
            'div.estante.estante--memorias.estante--vazia',
            {},
            h('p.hint.vazio-etapa', {}, 'Prateleira vazia: ainda nada contado desta etapa.'),
            h('span.estante-livro__tabua', { 'aria-hidden': 'true' }),
          ),
      h(
        'div.actions',
        {},
        linkButton('Contar uma memória desta etapa', 'pergunta', { etapa: etapa.id }, 'quiet'),
        restantes > 0 &&
          h(
            'a.btn.quiet',
            { href: hashFor('busca', { q: etapa.name }) },
            `Ver as ${memorias.length} memórias`,
          ),
      ),
    );
  }

  function resumo(total, comMemorias) {
    if (!total) {
      return h(
        'p.meta',
        { role: 'status' },
        'As cinco etapas estão vazias. Conta a primeira memória e a capa dela aparece aqui.',
      );
    }
    return h(
      'p.meta.linha-vida__resumo',
      { role: 'status' },
      h('span', {}, plural(total, 'memória', 'memórias')),
      h('span', {}, `${comMemorias} de 5 etapas com capas`),
    );
  }

  function bloco() {
    const todas = ctx.repo.all('memories');
    const porEtapa = new Map(STAGES.map((e) => [e.id, memoriesForStage(todas, e.id)]));
    const comMemorias = STAGES.filter((e) => porEtapa.get(e.id).length > 0).length;
    return [
      pageHead(
        'Linha do tempo',
        'Cinco estantes, uma por etapa da vida. Abre uma capa para reler a memória.',
      ),
      resumo(todas.length, comMemorias),
      STAGES.map((etapa) => prateleira(etapa, porEtapa.get(etapa.id))),
    ];
  }

  /** As fotografias das capas entram depois da pintura, cada uma à sua velocidade. */
  function carregarFotografias() {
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
          /* sem fotografia deste lado: a capa desenhada fica */
        });
    });
  }

  const pintar = () => {
    esquecerImagens();
    area.replaceChildren(...bloco().flat(Infinity).filter(Boolean));
    carregarFotografias();
  };

  const assinar = ctx.repo.subscribe(pintar);
  ctx.onLeave(assinar);
  ctx.onLeave(esquecerImagens);
  pintar();
  return area;
}
