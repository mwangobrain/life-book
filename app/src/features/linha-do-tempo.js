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
import { memoryCover, loadCoverPhotos } from '../ui/memory-cover.js';
import { STAGES } from '../core/constants.js';
import { memoriesForStage, emotionCounts } from '../core/memories.js';
import { ageAt, stageForAge } from '../core/dates.js';
import { joinList, plural } from '../core/text.js';
import { hashFor } from '../core/router.js';

/** Capas por prateleira: o resto fica a um clique, para a página não pesar. */
const POR_PRATELEIRA = 15;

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
                  memoryCover(memoria, { etapa, repo: ctx.repo }),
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

  const pintar = () => {
    esquecerImagens();
    area.replaceChildren(...bloco().flat(Infinity).filter(Boolean));
    loadCoverPhotos(ctx, area, urls);
  };

  const assinar = ctx.repo.subscribe(pintar);
  ctx.onLeave(assinar);
  ctx.onLeave(esquecerImagens);
  pintar();
  return area;
}
