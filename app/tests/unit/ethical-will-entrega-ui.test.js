// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../src/ui/feedback.js', () => ({
  toast: vi.fn(),
  confirmAction: vi.fn(async () => true),
  dialog: vi.fn(async () => null),
}));

import { toast } from '../../src/ui/feedback.js';
import { render } from '../../src/features/ethical-will.js';

const carta = {
  id: 'sl_1',
  kind: 'ethical-will',
  recipient: 'Ana',
  recipientEmail: 'ana@exemplo.ao',
  openDate: '2027-04-03',
  sealedAt: '2026-12-27T09:00:00.000Z',
  sealedBy: 'Miguel Diogo Evaristo',
  welcome: 'enviado',
  open: 'por_enviar',
  openedAt: null,
  revoked: false,
};

function contexto(api) {
  const commits = [];
  const seals = [];
  return {
    commits,
    profileId: 'p1',
    repo: {
      profile: () => ({ fullName: 'Miguel Diogo Evaristo', birthDate: '1948-03-12' }),
      device: async () => null,
      all: () => seals,
      subscribe: () => () => {},
      commit: async ({ put = [], remove = [] }) => {
        commits.push(...put);
        put.forEach(([, registo]) => seals.push(registo));
        remove.forEach(() => seals.shift());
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

const preencher = (form, valores) => {
  Object.entries(valores).forEach(([nome, valor]) => {
    const campo = form.elements[nome];
    campo.value = valor;
  });
  form.querySelector('button[type=submit]').click();
};

beforeEach(() => {
  document.body.replaceChildren();
  vi.clearAllMocks();
});

describe('ethical will entregue por email', () => {
  it('sela no dispositivo e manda o envelope cifrado ao servidor', async () => {
    const api = {
      sealCreate: vi.fn(async () => ({ seal: carta, entrega: 'enviado' })),
    };
    const ctx = contexto(api);
    const painel = await render(ctx);
    document.body.append(painel);
    await esperar(() => painel.querySelector('form'));

    preencher(painel.querySelector('form'), {
      kind: 'ethical-will',
      recipient: 'Ana',
      content: 'Filha, guarda o quintal.',
      recipientEmail: 'ana@exemplo.ao',
      openDate: '2027-04-03',
      password: 'frase-de-quatro-palavras',
      password2: 'frase-de-quatro-palavras',
    });

    await esperar(() => ctx.commits.some(([nome]) => nome === 'seals'));
    const [, guardada] = ctx.commits.find(([nome]) => nome === 'seals');
    expect(guardada.entrega).toMatchObject({
      id: 'sl_1',
      email: 'ana@exemplo.ao',
      welcome: 'enviado',
    });
    expect(guardada.envelope.ct).toBeTruthy();
    expect(api.sealCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        recipientEmail: 'ana@exemplo.ao',
        openDate: '2027-04-03',
        password: 'frase-de-quatro-palavras',
      }),
    );
    // O envelope vai cifrado; o texto não sai do dispositivo.
    expect(JSON.stringify(api.sealCreate.mock.calls[0][0].envelope)).not.toContain('quintal');
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('ana@exemplo.ao'));
  });

  it('sem conta ligada não sela com email e diz o que falta', async () => {
    const ctx = contexto(null);
    const painel = await render(ctx);
    document.body.append(painel);
    await esperar(() => painel.querySelector('form'));

    preencher(painel.querySelector('form'), {
      kind: 'ethical-will',
      recipient: 'Ana',
      content: 'Filha, guarda o quintal.',
      recipientEmail: 'ana@exemplo.ao',
      openDate: '2027-04-03',
      password: 'frase-de-quatro-palavras',
      password2: 'frase-de-quatro-palavras',
    });

    await esperar(() => painel.querySelector('.form-error').textContent);
    expect(painel.querySelector('.form-error').textContent).toContain('Os meus dados');
    expect(ctx.commits.length).toBe(0);
  });

  it('com email escolhido, a data de abertura passa a ser obrigatória', async () => {
    const api = { sealCreate: vi.fn() };
    const ctx = contexto(api);
    const painel = await render(ctx);
    document.body.append(painel);
    await esperar(() => painel.querySelector('form'));

    preencher(painel.querySelector('form'), {
      kind: 'ethical-will',
      recipient: 'Ana',
      content: 'Filha, guarda o quintal.',
      recipientEmail: 'ana@exemplo.ao',
      password: 'frase-de-quatro-palavras',
      password2: 'frase-de-quatro-palavras',
    });

    await esperar(() => painel.querySelector('.form-error').textContent);
    expect(painel.querySelector('.form-error').textContent).toContain(
      'data em que a carta se abre',
    );
    expect(api.sealCreate).not.toHaveBeenCalled();
  });

  it('se o servidor falhar a carta fica selada e pode ser entregue depois', async () => {
    const api = {
      sealCreate: vi.fn(async () => {
        throw new Error('sem rede');
      }),
    };
    const ctx = contexto(api);
    const painel = await render(ctx);
    document.body.append(painel);
    await esperar(() => painel.querySelector('form'));

    preencher(painel.querySelector('form'), {
      kind: 'ethical-will',
      recipient: 'Ana',
      content: 'Filha, guarda o quintal.',
      recipientEmail: 'ana@exemplo.ao',
      openDate: '2027-04-03',
      password: 'frase-de-quatro-palavras',
      password2: 'frase-de-quatro-palavras',
    });

    await esperar(() => ctx.commits.some(([nome]) => nome === 'seals'));
    const [, guardada] = ctx.commits.find(([nome]) => nome === 'seals');
    expect(guardada.envelope.ct).toBeTruthy();
    expect(guardada.entrega).toMatchObject({ id: null, email: 'ana@exemplo.ao' });
  });
});
