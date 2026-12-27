// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../src/ui/feedback.js', () => ({
  toast: vi.fn(),
  confirmAction: vi.fn(async () => true),
  dialog: vi.fn(async () => null),
}));

import { render } from '../../src/features/dados.js';
import { toast } from '../../src/ui/feedback.js';

const esperar = async (n = 10) => {
  for (let i = 0; i < n; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};
const botao = (raiz, texto) =>
  [...raiz.querySelectorAll('button')].find((b) => b.textContent.trim() === texto);

function contexto(blobsSync) {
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
      blob: async () => null,
    },
    sync: {
      config: () => ({
        baseUrl: 'https://a.ao',
        email: 'ana@exemplo.ao',
        tokens: {},
        crypto: { key: {} },
      }),
      state: () => ({ status: 'idle', message: '' }),
      api: () => ({}),
      subscribe: () => () => {},
    },
    blobsSync,
    profileId: 'p1',
    onLeave: () => {},
  };
}

const RESUMO = {
  pronto: true,
  local: 3,
  remoto: 2,
  bytes: 2 * 1024 * 1024,
  limite: 5 * 1024 * 1024 * 1024,
  faltamEnviar: 1,
  faltamTrazer: 1,
};

const blobsFalso = (over = {}) => ({
  resumo: vi.fn(async () => RESUMO),
  enviarFaltam: vi.fn(async () => 1),
  trazerFaltam: vi.fn(async () => 1),
  estado: () => ({ mensagem: '' }),
  subscribe: () => () => {},
  ...over,
});

beforeEach(() => {
  document.body.replaceChildren();
  vi.clearAllMocks();
});

describe('Ficheiros em Os meus dados', () => {
  it('mostra o que está aqui, no servidor e quanto falta, com a quota', async () => {
    const node = await render(contexto(blobsFalso()));
    document.body.append(node);
    await esperar();
    expect(node.textContent).toContain('Ficheiros');
    expect(node.textContent).toContain('3 ficheiro(s) neste dispositivo, 2 no servidor');
    expect(node.textContent).toContain('2.0 MB de 5.0 GB');
    expect(node.textContent).toContain('1 por enviar');
    expect(node.textContent).toContain('1 por trazer para este dispositivo');
  });

  it('«Enviar os que faltam» chama o envio e volta a contar', async () => {
    const blobs = blobsFalso();
    const node = await render(contexto(blobs));
    document.body.append(node);
    await esperar();
    botao(node, 'Enviar os que faltam').click();
    await vi.waitFor(() => expect(blobs.enviarFaltam).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(blobs.resumo).toHaveBeenCalledTimes(2));
  });

  it('um erro no envio aparece em aviso, sem partir o ecrã', async () => {
    const blobs = blobsFalso({
      enviarFaltam: vi.fn(async () => {
        throw new Error('O pacote está cheio.');
      }),
    });
    const node = await render(contexto(blobs));
    document.body.append(node);
    await esperar();
    botao(node, 'Enviar os que faltam').click();
    await vi.waitFor(() =>
      expect(toast).toHaveBeenCalledWith(expect.stringContaining('pacote está cheio'), 'error'),
    );
  });

  it('sem conta ligada explica que os ficheiros só sobem com a sincronização', async () => {
    const blobs = blobsFalso({ resumo: vi.fn(async () => ({ pronto: false, local: 4 })) });
    const node = await render(contexto(blobs));
    document.body.append(node);
    await esperar();
    expect(node.textContent).toContain('Liga a conta em Sincronização');
    expect(botao(node, 'Enviar os que faltam')).toBeUndefined();
  });
});
