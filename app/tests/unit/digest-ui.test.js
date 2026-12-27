// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../src/ui/feedback.js', () => ({
  toast: vi.fn(),
  confirmAction: vi.fn(async () => true),
  dialog: vi.fn(async () => null),
}));

import { render } from '../../src/features/dados.js';
import { toast } from '../../src/ui/feedback.js';

const esperar = async (n = 8) => {
  for (let i = 0; i < n; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

const botao = (raiz, texto) =>
  [...raiz.querySelectorAll('button')].find((b) => b.textContent.trim() === texto);

function contexto(api) {
  return {
    repo: {
      device: async () => null,
      profile: () => ({ fullName: 'Ana Silva', birthDate: '1958-03-12' }),
      accounts: async () => [{ id: 'p1', name: 'Ana' }],
      all: () => [],
      subscribe: () => () => {},
      pendingCount: () => 0,
      snapshot: () => ({}),
      blobRecords: async () => [],
    },
    sync: {
      config: () => ({ baseUrl: 'https://a.ao', email: 'ana@exemplo.ao', tokens: {} }),
      state: () => ({ status: 'idle', message: '' }),
      api: () => api,
      subscribe: () => () => {},
    },
    profileId: 'p1',
    onLeave: () => {},
  };
}

const DIGEST = {
  enabled: false,
  email: 'ana@exemplo.ao',
  lastSentAt: '',
  nextAt: '2026-12-28T09:00:00.000Z',
  enviados: 0,
};

beforeEach(() => {
  document.body.replaceChildren();
  vi.clearAllMocks();
});

describe('Pergunta da semana em Os meus dados', () => {
  it('mostra o estado e liga com um clique', async () => {
    const api = {
      getDigest: vi.fn(async () => DIGEST),
      setDigest: vi.fn(async () => ({
        ...DIGEST,
        enabled: true,
        nextAt: '2026-12-28T09:00:00.000Z',
      })),
    };
    const node = await render(contexto(api));
    document.body.append(node);
    await esperar();
    expect(node.textContent).toContain('Uma pergunta por semana');
    expect(node.textContent).toContain('Desligada');
    botao(node, 'Quero receber').click();
    await vi.waitFor(() => expect(api.setDigest).toHaveBeenCalled());
    expect(api.setDigest.mock.calls[0][0]).toEqual({
      enabled: true,
      email: 'ana@exemplo.ao',
    });
    await vi.waitFor(() => expect(node.textContent).toContain('Segue para ana@exemplo.ao'));
    expect(toast).toHaveBeenCalledWith('Pergunta da semana ligada.');
  });

  it('desliga sem perder o email escolhido', async () => {
    const api = {
      getDigest: vi.fn(async () => ({ ...DIGEST, enabled: true, email: 'filho@exemplo.ao' })),
      setDigest: vi.fn(async () => ({ ...DIGEST, enabled: false, email: 'filho@exemplo.ao' })),
    };
    const node = await render(contexto(api));
    document.body.append(node);
    await esperar();
    botao(node, 'Desligar').click();
    await vi.waitFor(() => expect(api.setDigest).toHaveBeenCalled());
    expect(api.setDigest.mock.calls[0][0]).toEqual({ enabled: false, email: 'filho@exemplo.ao' });
    await vi.waitFor(() => expect(node.textContent).toContain('Desligada'));
  });

  it('sem conta ligada explica e não chama o servidor', async () => {
    const api = { getDigest: vi.fn(), setDigest: vi.fn() };
    const ctx = contexto(api);
    ctx.sync.config = () => null;
    const node = await render(ctx);
    document.body.append(node);
    await esperar();
    expect(node.textContent).toContain('Liga a conta em Sincronização');
    expect(api.getDigest).not.toHaveBeenCalled();
  });

  it('um erro do servidor não parte o ecrã', async () => {
    const api = {
      getDigest: vi.fn(async () => {
        throw new Error('sem rede');
      }),
      setDigest: vi.fn(),
    };
    const node = await render(contexto(api));
    document.body.append(node);
    await esperar();
    expect(node.textContent).toContain('Não consegui falar com o servidor');
    expect(botao(node, 'Tentar de novo')).toBeTruthy();
  });
});
