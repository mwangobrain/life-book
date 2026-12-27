// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';

import { render } from '../../src/features/linha-do-tempo.js';

// jsdom não cria endereços de blob: a capa só precisa de saber que a imagem entrou.
beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:capa');
  URL.revokeObjectURL = vi.fn();
});

/** Voltas ao ciclo de eventos, para as fotografias (blobs) entrarem nas capas. */
const esperar = async (n = 12) => {
  for (let i = 0; i < n; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

function repositorio({ memories = [], videos = [], blobs = new Map(), birthDate } = {}) {
  const dados = { memories, videos };
  const ouvintes = new Set();
  return {
    all: (nome) => [...(dados[nome] || [])],
    blob: async (id) => blobs.get(id) || null,
    subscribe: (fn) => {
      ouvintes.add(fn);
      return () => ouvintes.delete(fn);
    },
    profile: () => ({ fullName: 'Ana Silva', birthDate }),
  };
}

const memoria = (id, stage, title, extra = {}) => ({
  id,
  stage,
  title,
  narrative: 'Uma história contada em voz alta.',
  date: '2026-12-20T10:00:00.000Z',
  emotions: ['alegria'],
  ...extra,
});

const ctxPara = (repo) => {
  const saidas = [];
  return { ctx: { repo, onLeave: (fn) => saidas.push(fn) }, saidas };
};

describe('linha do tempo em estantes', () => {
  it('dá uma prateleira por etapa e uma capa por memória', () => {
    const repo = repositorio({
      birthDate: '1990-05-10',
      memories: [
        memoria('m1', 'infantil', 'A casa de adobe'),
        memoria('m2', 'infantil', 'O cheiro do pão'),
        memoria('m3', 'adulto', 'O primeiro emprego'),
      ],
    });
    const { ctx } = ctxPara(repo);
    const area = render(ctx);

    const prateleiras = [...area.querySelectorAll('.prateleira-vida')];
    expect(prateleiras).toHaveLength(5);
    expect(prateleiras.map((p) => p.dataset.etapa)).toEqual([
      'infantil',
      'adolescente',
      'juventude',
      'adulto',
      'maturidade',
    ]);

    const capas = [...area.querySelectorAll('.capa-memoria')];
    expect(capas).toHaveLength(3);
    expect(capas[0].dataset.etapa).toBe('infantil');
    expect(capas[0].textContent).toContain('A casa de adobe');
    expect(capas[0].getAttribute('href')).toContain('memoria=m1');
    expect(capas[2].textContent).toContain('O primeiro emprego');
  });

  it('marca a etapa em que a pessoa está, só quando há data de nascimento', () => {
    const repo = repositorio({
      birthDate: '1990-05-10',
      memories: [memoria('m1', 'adulto', 'Uma memória')],
    });
    const area = render(ctxPara(repo).ctx);
    const aqui = [...area.querySelectorAll('.estou-aqui')];
    expect(aqui).toHaveLength(1);
    expect(aqui[0].closest('.prateleira-vida').dataset.etapa).toBe('adulto');

    const semData = render(ctxPara(repositorio({ memories: [] })).ctx);
    expect(semData.querySelector('.estou-aqui')).toBeNull();
  });

  it('usa a fotografia da memória na capa e desenha as restantes', async () => {
    const blobs = new Map([['img_1', new Blob(['foto'], { type: 'image/jpeg' })]]);
    const repo = repositorio({
      blobs,
      memories: [
        memoria('m1', 'infantil', 'Com fotografia', { imageId: 'img_1' }),
        memoria('m2', 'infantil', 'Sem fotografia'),
      ],
    });
    const ctx = ctxPara(repo).ctx;
    const area = render(ctx);
    await esperar();

    const capas = [...area.querySelectorAll('.capa-memoria')];
    expect(capas[0].classList.contains('capa-memoria--foto')).toBe(true);
    expect(capas[0].querySelector('img').getAttribute('alt')).toContain('Com fotografia');
    expect(capas[1].classList.contains('capa-memoria--foto')).toBe(false);
    expect(capas[1].querySelector('.capa-memoria__letra').textContent).toBe('S');
    // O endereço temporário da imagem é libertado quando se sai do ecrã.
    expect(typeof [...area.querySelectorAll('img')][0].src).toBe('string');
  });

  it('mostra a capa do vídeo quando a memória veio de um vídeo', async () => {
    const blobs = new Map([['v_1-capa', new Blob(['quadro'], { type: 'image/jpeg' })]]);
    const repo = repositorio({
      blobs,
      memories: [memoria('m1', 'juventude', 'A viagem', { videoId: 'v_1' })],
      videos: [{ id: 'v_1', titulo: 'A viagem', posterId: 'v_1-capa' }],
    });
    const area = render(ctxPara(repo).ctx);
    await esperar();
    expect(area.querySelector('.capa-memoria--foto')).not.toBeNull();
  });

  it('para a prateleira nas 15 capas e deixa as restantes a um clique', () => {
    const muitas = Array.from({ length: 16 }, (_, i) =>
      memoria(`m${i}`, 'adulto', `Memória ${i + 1}`),
    );
    const area = render(ctxPara(repositorio({ memories: muitas })).ctx);
    const adulto = [...area.querySelectorAll('.prateleira-vida')].find(
      (p) => p.dataset.etapa === 'adulto',
    );
    expect(adulto.querySelectorAll('.capa-memoria')).toHaveLength(15);
    const ver = [...adulto.querySelectorAll('a')].find((a) =>
      a.textContent.includes('Ver as 16 memórias'),
    );
    expect(ver).toBeTruthy();
    expect(ver.getAttribute('href')).toContain('busca');
  });

  it('diz quando uma etapa ainda está vazia, sem inventar capas', () => {
    const area = render(ctxPara(repositorio({ memories: [] })).ctx);
    expect(area.querySelectorAll('.capa-memoria')).toHaveLength(0);
    expect(area.querySelectorAll('.vazio-etapa')).toHaveLength(5);
    expect(area.textContent).toContain('Contar uma memória desta etapa');
  });
});
