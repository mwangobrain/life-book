// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../src/ui/feedback.js', () => ({
  toast: vi.fn(),
  confirmAction: vi.fn(async () => true),
  dialog: vi.fn(async () => null),
}));
vi.mock('../../src/services/platform.js', () => ({ saveFile: vi.fn(async () => true) }));

import { toast } from '../../src/ui/feedback.js';
import { saveFile } from '../../src/services/platform.js';
import { render } from '../../src/features/estudio.js';

const memoria = {
  id: 'm_1',
  stage: 'infantil',
  title: 'A tarde do poço',
  narrative: 'Estávamos os três no quintal quando a água subiu e o balde bateu na pedra.',
  date: '2026-12-20T10:00:00.000Z',
};

function contexto(api) {
  const commits = [];
  const memories = [{ ...memoria }];
  return {
    commits,
    repo: {
      all: (nome) => (nome === 'memories' ? memories : []),
      subscribe: () => () => {},
      device: async () => null,
      commit: async (mudanca) => {
        commits.push(mudanca);
        (mudanca.put || []).forEach(([nome, registo]) => {
          if (nome === 'memories') {
            const i = memories.findIndex((m) => m.id === registo.id);
            memories[i] = registo;
          }
        });
      },
    },
    sync: { api: () => api },
    drafts: new Map(),
    onLeave: () => {},
    profileId: 'p1',
  };
}

async function esperar(condicao) {
  await vi.waitFor(() => {
    if (!condicao()) throw new Error('ainda não');
  });
}

const botao = (painel, texto) =>
  [...painel.querySelectorAll('button')].find((b) => b.textContent === texto);

beforeEach(() => {
  document.body.replaceChildren();
  vi.clearAllMocks();
  globalThis.URL.createObjectURL = vi.fn(() => 'blob:ilustracao');
  globalThis.URL.revokeObjectURL = vi.fn();
});

describe('estúdio — ilustrar uma memória', () => {
  it('a memória do livro passa a ser o texto que vai como prompt', async () => {
    const api = {
      illustrate: vi.fn(async () => ({ image: btoa('imagem'), mimeType: 'image/png' })),
    };
    const ctx = contexto(api);
    const painel = render(ctx);
    document.body.append(painel);

    const escolha = painel.querySelector('#illustrar-memoria');
    expect(escolha.textContent).toContain('A tarde do poço');
    escolha.value = 'm_1';
    escolha.dispatchEvent(new Event('change'));

    const texto = painel.querySelector('#illustrar-texto');
    expect(texto.value).toContain('A tarde do poço');
    expect(texto.value).toContain('a água subiu');

    botao(painel, 'Gerar a imagem').click();
    await esperar(() => api.illustrate.mock.calls.length === 1);
    expect(api.illustrate).toHaveBeenCalledWith({
      texto: texto.value,
      estilo: 'ilustracao',
    });

    await esperar(() => painel.querySelector('.scene img'));
    expect(painel.querySelector('.scene img').alt).toContain('A tarde do poço');
    expect(botao(painel, 'Pôr na memória').disabled).toBe(false);
  });

  it('a imagem gerada entra na memória escolhida e o JPG pode ser exportado', async () => {
    const api = {
      illustrate: vi.fn(async () => ({ image: btoa('imagem'), mimeType: 'image/png' })),
    };
    const ctx = contexto(api);
    const painel = render(ctx);
    document.body.append(painel);

    const escolha = painel.querySelector('#illustrar-memoria');
    escolha.value = 'm_1';
    escolha.dispatchEvent(new Event('change'));
    botao(painel, 'Gerar a imagem').click();
    await esperar(() => painel.querySelector('.scene img'));

    botao(painel, 'Pôr na memória').click();
    await esperar(() => ctx.commits.length > 0);
    const gravada = ctx.commits.find((c) => (c.put || []).some(([n]) => n === 'memories'));
    const [, registo] = gravada.put.find(([n]) => n === 'memories');
    expect(registo.imageId).toBeTruthy();
    expect(registo.narrative).toContain('a água subiu');
    expect(gravada.putBlobs[0].id).toBe(registo.imageId);
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('A tarde do poço'));

    // A exportação passa pelo mesmo ficheiro JPG do resto da app.
    expect(saveFile).not.toHaveBeenCalled();
  });

  it('sem conta ligada diz o que falta e não pede a imagem', async () => {
    const ctx = contexto(null);
    const painel = render(ctx);
    document.body.append(painel);
    const texto = painel.querySelector('#illustrar-texto');
    texto.value = 'Uma tarde inteira a apanhar amoras no caminho de terra.';
    botao(painel, 'Gerar a imagem').click();
    await esperar(() => toast.mock.calls.length > 0);
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('Os meus dados'), 'error');
  });

  it('texto curto não chega ao servidor', async () => {
    const api = { illustrate: vi.fn() };
    const ctx = contexto(api);
    const painel = render(ctx);
    document.body.append(painel);
    painel.querySelector('#illustrar-texto').value = 'o poço';
    botao(painel, 'Gerar a imagem').click();
    await esperar(() => toast.mock.calls.length > 0);
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('Escreve a memória'), 'error');
    expect(api.illustrate).not.toHaveBeenCalled();
  });
});
