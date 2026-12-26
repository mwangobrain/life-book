// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../src/ui/feedback.js', () => ({
  toast: vi.fn(),
  confirmAction: vi.fn(async () => true),
  dialog: vi.fn(async () => null),
}));

import { colaboracaoDistante } from '../../src/features/colaboracao-distante.js';

const link = {
  id: 'cl_1',
  url: 'https://app/colab.html?t=abc',
  createdAt: '2026-12-20T10:00:00.000Z',
  expiresAt: '2027-02-18T10:00:00.000Z',
  pending: 0,
};

const submissao = (over = {}) => ({
  id: 'cs_1',
  authorName: 'Tia Amélia',
  title: 'A tarde do poço',
  narrative: 'Estávamos os três no quintal quando a água subiu.',
  transcribed: true,
  hasImage: false,
  status: 'pending',
  stage: 'infantil',
  createdAt: '2026-12-26T09:00:00.000Z',
  ...over,
});

function contexto(api) {
  const commits = [];
  return {
    commits,
    repo: {
      profile: () => ({ fullName: 'Miguel Diogo Evaristo', birthDate: '1948-03-12' }),
      commit: async ({ put = [] }) => {
        commits.push(...put);
      },
    },
    sync: { api: () => api },
    drafts: new Map(),
    onLeave: () => {},
  };
}

async function esperar(condicao) {
  await vi.waitFor(() => {
    if (!condicao()) throw new Error('ainda não');
  });
}

beforeEach(() => {
  document.body.replaceChildren();
});

describe('colaboração à distância', () => {
  it('sem conta ligada explica o que falta', () => {
    const painel = colaboracaoDistante(contexto(null));
    document.body.append(painel);
    expect(painel.querySelector('.warning').textContent).toContain('Sincronização');
    expect(painel.querySelector('form')).toBeNull();
  });

  it('cria o link com o nome do dono e mostra-o para copiar', async () => {
    const api = {
      collabLinks: vi.fn(async () => ({ links: [] })),
      collabSubmissions: vi.fn(async () => ({ submissions: [] })),
      collabCreateLink: vi.fn(async () => ({ link })),
    };
    const painel = colaboracaoDistante(contexto(api));
    document.body.append(painel);
    await esperar(() => painel.querySelector('form'));

    painel.querySelector('form button[type=submit]').click();
    await esperar(() => painel.querySelector('.link-caixa'));

    expect(api.collabCreateLink).toHaveBeenCalledWith(
      expect.objectContaining({ ownerName: 'Miguel Diogo Evaristo' }),
    );
    expect(painel.querySelector('.link-caixa input').value).toBe(link.url);
    expect(painel.querySelector('.link-caixa').textContent).toContain('Copiar');
  });

  it('mostra o que chegou por link e aprova, criando a memória no livro', async () => {
    const api = {
      collabLinks: vi.fn(async () => ({ links: [link] })),
      collabSubmissions: vi
        .fn()
        .mockResolvedValueOnce({ submissions: [submissao()] })
        .mockResolvedValue({ submissions: [] }),
      collabReview: vi.fn(async () => ({ status: 'approved', thanked: true })),
    };
    const ctx = contexto(api);
    const painel = colaboracaoDistante(ctx);
    document.body.append(painel);
    await esperar(() => painel.querySelector('.records'));

    expect(painel.querySelector('.records').textContent).toContain('Tia Amélia');
    expect(painel.querySelector('.records').textContent).toContain('escrita por voz');

    [...painel.querySelectorAll('button')].find((b) => b.textContent === 'Aprovar').click();
    await esperar(() => ctx.commits.some(([nome]) => nome === 'memories'));

    const memoria = ctx.commits.find(([nome]) => nome === 'memories')[1];
    expect(memoria.title).toBe('A tarde do poço');
    expect(memoria.stage).toBe('infantil');
    expect(memoria.source).toContain('Tia Amélia');
    expect(api.collabReview).toHaveBeenCalledWith('cs_1', 'approve');
  });

  it('recusar apaga do servidor e não cria memória', async () => {
    const api = {
      collabLinks: vi.fn(async () => ({ links: [link] })),
      collabSubmissions: vi
        .fn()
        .mockResolvedValueOnce({ submissions: [submissao({ id: 'cs_2' })] })
        .mockResolvedValue({ submissions: [] }),
      collabReview: vi.fn(async () => ({ status: 'rejected', thanked: false })),
    };
    const ctx = contexto(api);
    const painel = colaboracaoDistante(ctx);
    document.body.append(painel);
    await esperar(() => painel.querySelector('.records'));

    [...painel.querySelectorAll('button')].find((b) => b.textContent === 'Recusar').click();
    await esperar(() => api.collabReview.mock.calls.length === 1);

    expect(api.collabReview).toHaveBeenCalledWith('cs_2', 'reject');
    expect(ctx.commits.filter(([nome]) => nome === 'memories')).toHaveLength(0);
  });
});
