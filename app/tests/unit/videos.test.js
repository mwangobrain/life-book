// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../src/ui/feedback.js', () => ({
  toast: vi.fn(),
  confirmAction: vi.fn(async () => true),
  dialog: vi.fn(async () => null),
}));

import { render, explicarErroDeVideo, MAX_SELAR } from '../../src/features/videos.js';
import { cleanRecord } from '../../src/core/schema.js';
import { ApiError, NetworkError } from '../../src/services/api.js';
import { toast } from '../../src/ui/feedback.js';

const esperar = async (n = 10) => {
  for (let i = 0; i < n; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

const botao = (raiz, texto) =>
  [...raiz.querySelectorAll('button')].find((b) => b.textContent.trim() === texto);

function repositorio(inicial = {}) {
  const dados = { videos: [], memories: [], ...inicial };
  const blobs = new Map();
  const ouvintes = new Set();
  return {
    dados,
    blobs,
    all: (nome) => [...(dados[nome] || [])],
    get: (nome, id) => (dados[nome] || []).find((r) => r.id === id) || null,
    blob: async (id) => blobs.get(id) || null,
    commit: async ({ put = [], remove = [], putBlobs = [] } = {}) => {
      put.forEach(([nome, registo]) => {
        const lista = dados[nome] || (dados[nome] = []);
        const i = lista.findIndex((r) => r.id === registo.id);
        if (i >= 0) lista[i] = registo;
        else lista.push(registo);
      });
      remove.forEach(([nome, id]) => {
        dados[nome] = (dados[nome] || []).filter((r) => r.id !== id);
      });
      putBlobs.forEach(({ id, blob }) => blobs.set(id, blob));
      ouvintes.forEach((fn) => fn());
    },
    subscribe: (fn) => {
      ouvintes.add(fn);
      return () => ouvintes.delete(fn);
    },
    profile: () => ({ fullName: 'Ana Silva' }),
  };
}

const VIDEO = {
  id: 'v_1',
  updatedAt: '2026-12-27T10:00:00.000Z',
  criadoEm: '2026-12-27T10:00:00.000Z',
  titulo: 'A tarde no quintal',
  data: '2026-12-27T10:00:00.000Z',
  duracao: 42,
  mimeType: 'video/webm',
  blobId: 'v_1',
  posterId: '',
  transcricao: 'Estávamos os três no quintal quando a água subiu.',
  memoriaId: '',
  selado: false,
};

const contexto = (repo, api) => ({
  repo,
  sync: { api: () => api },
  onLeave: () => {},
  profileId: 'p1',
});

beforeEach(() => {
  document.body.replaceChildren();
  vi.clearAllMocks();
});

describe('Vídeos: estante e ligação às memórias', () => {
  it('o vídeo guardado passa a validação do perfil', () => {
    expect(() => cleanRecord('videos', VIDEO)).not.toThrow();
  });

  it('mostra a estante e abre o detalhe com a transcrição', async () => {
    const repo = repositorio({ videos: [VIDEO] });
    const node = render(contexto(repo, null));
    document.body.append(node);
    await esperar();
    expect(node.textContent).toContain('A tarde no quintal');
    expect(node.textContent).toContain('sem memória');

    node.querySelector('.capa-video').click();
    await esperar();
    expect(node.textContent).toContain('A fala, em texto');
    expect(node.textContent).toContain('Estávamos os três no quintal');
    expect(node.textContent).toContain('Selar este vídeo');
  });

  it('«Criar a memória» guarda o texto e liga o vídeo à memória', async () => {
    const repo = repositorio({ videos: [VIDEO] });
    const node = render(contexto(repo, { sealCreate: vi.fn() }));
    document.body.append(node);
    await esperar();
    node.querySelector('.capa-video').click();
    await esperar();
    botao(node, 'Criar a memória').click();

    await vi.waitFor(() => expect(repo.dados.memories).toHaveLength(1));
    expect(repo.dados.memories[0]).toMatchObject({
      title: 'A tarde no quintal',
      source: 'video',
      videoId: 'v_1',
    });
    expect(repo.dados.memories[0].narrative).toContain('quintal');
    expect(repo.dados.videos[0].memoriaId).toBe(repo.dados.memories[0].id);
    await vi.waitFor(() =>
      expect(toast).toHaveBeenCalledWith(expect.stringContaining('A memória foi criada')),
    );
  });

  it('a transcrição chega pelo servidor e fica no vídeo', async () => {
    const repo = repositorio({ videos: [{ ...VIDEO, transcricao: '' }] });
    repo.blobs.set('v_1', new Blob(['video'], { type: 'video/webm' }));
    const api = {
      importTranscribe: vi.fn(async () => ({ texto: 'A voz do meu pai a contar a história.' })),
    };
    const node = render(contexto(repo, api));
    document.body.append(node);
    await esperar();
    node.querySelector('.capa-video').click();
    await esperar();
    botao(node, 'Transcrever a fala').click();

    await vi.waitFor(() => expect(api.importTranscribe).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(repo.dados.videos[0].transcricao).toContain('A voz do meu pai'));
  });

  it('sem conta ligada a transcrição diz o que falta', async () => {
    const repo = repositorio({ videos: [{ ...VIDEO, transcricao: '' }] });
    repo.blobs.set('v_1', new Blob(['video'], { type: 'video/webm' }));
    const node = render(contexto(repo, null));
    document.body.append(node);
    await esperar();
    node.querySelector('.capa-video').click();
    await esperar();
    botao(node, 'Transcrever a fala').click();
    await vi.waitFor(() =>
      expect(toast).toHaveBeenCalledWith(expect.stringContaining('Liga a conta'), 'error'),
    );
  });

  it('um vídeo acima do limite de selo é recusado com uma frase clara', async () => {
    const repo = repositorio({ videos: [VIDEO] });
    repo.blobs.set('v_1', new Blob([new Uint8Array(MAX_SELAR + 10)], { type: 'video/webm' }));
    const api = { sealCreate: vi.fn() };
    const node = render(contexto(repo, api));
    document.body.append(node);
    await esperar();
    node.querySelector('.capa-video').click();
    await esperar();
    const form = [...node.querySelectorAll('form')].at(-1);
    form.querySelector('[name="recipient"]').value = 'Filho';
    form.querySelector('[name="email"]').value = 'filho@exemplo.ao';
    form.querySelector('[name="openDate"]').value = '2030-01-01';
    form.querySelector('[name="password"]').value = 'palavra-secreta';
    form.querySelector('[name="password2"]').value = 'palavra-secreta';
    form.querySelector('.btn.primary').click();
    await vi.waitFor(() =>
      expect(form.querySelector('.form-error').textContent).toMatch(/até 10 MB/),
    );
    expect(api.sealCreate).not.toHaveBeenCalled();
  });
});

describe('explicarErroDeVideo', () => {
  it('traduz os erros do servidor', () => {
    expect(explicarErroDeVideo(new ApiError(503, 'transcribe_unavailable', 'x'))).toMatch(
      /não está configurada/,
    );
    expect(explicarErroDeVideo(new ApiError(422, 'voice_empty', 'x'))).toMatch(/fala/);
    expect(explicarErroDeVideo(new ApiError(429, 'rate_limited', 'x'))).toMatch(/muitos pedidos/);
    expect(explicarErroDeVideo(new NetworkError())).toMatch(/falar com o servidor/);
  });
});
