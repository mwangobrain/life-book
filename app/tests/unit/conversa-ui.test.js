// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../src/ui/feedback.js', () => ({
  toast: vi.fn(),
  confirmAction: vi.fn(async () => true),
  dialog: vi.fn(async () => null),
}));

// A cifra do browser fica de fora: aqui interessa o fluxo, não a criptografia
// (é o `conversa.test.js` que a corre a sério). Guarda-se a palavra-passe no ct.
vi.mock('../../src/core/crypto.js', () => {
  class WrongPasswordError extends Error {
    constructor() {
      super('Palavra-passe errada ou conteúdo alterado.');
      this.name = 'WrongPasswordError';
    }
  }
  return {
    WrongPasswordError,
    sealText: vi.fn(async (texto, senha) => ({
      v: 1,
      alg: 'PBKDF2-SHA256/AES-256-GCM',
      iterations: 1000,
      salt: 'c2FsdA==',
      iv: 'aXY=',
      ct: `cifrado:${senha}:${texto}`,
    })),
    openText: vi.fn(async (envelope, senha) => {
      const prefixo = `cifrado:${senha}:`;
      if (!String(envelope.ct).startsWith(prefixo)) throw new WrongPasswordError();
      return String(envelope.ct).slice(prefixo.length);
    }),
  };
});

import { render } from '../../src/features/conversa.js';

let perfil = 0;

function contexto({ api, conversas = [] } = {}) {
  perfil += 1;
  const store = { conversas: [...conversas] };
  const repo = {
    all: (nome) => [...(store[nome] || [])],
    async commit({ put = [], remove = [] }) {
      put.forEach(([nome, record]) => {
        store[nome] = (store[nome] || []).filter((r) => r.id !== record.id);
        store[nome].push({ ...record });
      });
      remove.forEach(([nome, id]) => {
        store[nome] = (store[nome] || []).filter((r) => r.id !== id);
      });
    },
  };
  return {
    ctx: {
      repo,
      drafts: new Map(),
      profileId: `pf_${perfil}`,
      sync: { api: () => (api === undefined ? null : api) },
      onLeave: () => {},
    },
    store,
  };
}

const apiFalsa = (resposta = 'Isso que contaste deve ter pesado.') => ({
  conversar: vi.fn(async () => ({ resposta })),
});

async function esperar(condicao) {
  await vi.waitFor(() => {
    if (!condicao()) throw new Error('ainda não');
  });
}

const subir = async (ctx, { senha = 'palavra-forte', senha2 = 'palavra-forte' } = {}) => {
  const node = render(ctx);
  document.body.append(node);
  const formulario = node.querySelector('form');
  if (senha) {
    node.querySelector('[name=senha]').value = senha;
    if (node.querySelector('[name=senha2]')) node.querySelector('[name=senha2]').value = senha2;
    formulario.dispatchEvent(new Event('submit'));
    await esperar(() => node.querySelector('.conversa'));
  }
  return node;
};

beforeEach(() => {
  document.body.replaceChildren();
});

describe('conversa segura: primeiro acesso', () => {
  it('pede a palavra-passe duas vezes e recusa se não forem iguais', async () => {
    const { ctx, store } = contexto({ api: apiFalsa() });
    const node = render(ctx);
    document.body.append(node);

    expect(node.querySelectorAll('input[type=password]')).toHaveLength(2);
    node.querySelector('[name=senha]').value = 'palavra-forte';
    node.querySelector('[name=senha2]').value = 'outra-coisa';
    node.querySelector('form').dispatchEvent(new Event('submit'));
    await esperar(() => node.querySelector('.form-error').textContent.length > 0);
    expect(node.querySelector('.form-error').textContent).toContain('iguais');
    expect(store.conversas).toHaveLength(0);
  });

  it('exige pelo menos 8 caracteres', async () => {
    const { ctx } = contexto({ api: apiFalsa() });
    const node = render(ctx);
    document.body.append(node);
    node.querySelector('[name=senha]').value = 'curta';
    node.querySelector('[name=senha2]').value = 'curta';
    node.querySelector('form').dispatchEvent(new Event('submit'));
    await esperar(() => node.querySelector('.form-error').textContent.length > 0);
    expect(node.querySelector('.form-error').textContent).toContain('8 caracteres');
  });
});

describe('conversa segura: falar', () => {
  it('envia a mensagem, mostra a resposta e guarda tudo num envelope', async () => {
    const api = apiFalsa('Sinto muito. O que te lembras daquele dia?');
    const { ctx, store } = contexto({ api });
    const node = await subir(ctx);

    const caixa = node.querySelector('textarea[name=texto]');
    expect(caixa).toBeTruthy();
    caixa.value = 'Perdi o meu pai em outubro.';
    caixa.dispatchEvent(new Event('input', { bubbles: true }));
    node.querySelector('.composer button.btn.primary').click();

    await esperar(() => store.conversas.length === 1 && store.conversas[0].count === 2);
    expect(api.conversar).toHaveBeenCalledWith({
      mensagens: [{ papel: 'utilizador', texto: 'Perdi o meu pai em outubro.' }],
    });
    await esperar(() => node.querySelectorAll('.fala').length === 2);
    expect(node.querySelector('.fala.acompanhante').textContent).toContain('Sinto muito');
    expect(store.conversas[0].envelope).toBeTruthy();
    expect(node.querySelector('textarea[name=texto]').value).toBe('');
  });

  it('se o acompanhante falhar, a mensagem fica guardada e há como tentar outra vez', async () => {
    const api = {
      conversar: vi
        .fn()
        .mockRejectedValueOnce(new Error('sem rede'))
        .mockResolvedValueOnce({ resposta: 'Estou aqui.' }),
    };
    const { ctx, store } = contexto({ api });
    const node = await subir(ctx);

    const caixa = node.querySelector('textarea[name=texto]');
    caixa.value = 'Hoje foi difícil.';
    caixa.dispatchEvent(new Event('input', { bubbles: true }));
    node.querySelector('.composer button.btn.primary').click();

    await esperar(() => node.querySelector('.form-error'));
    expect(store.conversas[0].count).toBe(1);
    expect(node.querySelector('.form-error').textContent).toContain('ficou guardada');

    [...node.querySelectorAll('button')].find((b) => b.textContent === 'Tentar outra vez').click();
    await esperar(() => store.conversas[0].count === 2);
    expect(api.conversar).toHaveBeenCalledTimes(2);
  });

  it('sem conta ligada o aviso está à vista antes de escrever e há um atalho para ligar', async () => {
    const { ctx } = contexto({ api: null });
    const node = await subir(ctx);
    const aviso = node.querySelector('.conexao');
    expect(aviso).toBeTruthy();
    expect(aviso.textContent).toContain('Sincronização');
    expect(aviso.querySelector('a[href*="dados"]')).toBeTruthy();
    expect(node.querySelector('.composer .hint').textContent).toContain('Liga a conta');
    node.remove();
  });

  it('com a conta ligada o aviso desaparece', async () => {
    const { ctx } = contexto({ api: apiFalsa() });
    const node = await subir(ctx);
    expect(node.querySelector('.conexao')).toBeNull();
    expect(node.querySelector('.composer .hint').textContent).toContain('/4000');
    node.remove();
  });

  it('o que está escrito não se perde ao sair da página', async () => {
    const { ctx } = contexto({ api: null });
    const primeiro = await subir(ctx);
    const caixa = primeiro.querySelector('textarea[name=texto]');
    caixa.value = 'Uma frase a meio de escrever.';
    caixa.dispatchEvent(new Event('input', { bubbles: true }));
    primeiro.remove();

    const segundo = render(ctx);
    document.body.append(segundo);
    expect(segundo.querySelector('textarea[name=texto]').value).toBe(
      'Uma frase a meio de escrever.',
    );
    segundo.remove();
  });

  it('sem conta ligada explica o que falta e não inventa resposta', async () => {
    const { ctx, store } = contexto({ api: null });
    const node = await subir(ctx);

    const caixa = node.querySelector('textarea[name=texto]');
    caixa.value = 'Quero falar com alguém.';
    caixa.dispatchEvent(new Event('input', { bubbles: true }));
    node.querySelector('.composer button.btn.primary').click();

    await esperar(() => node.querySelector('.form-error'));
    expect(node.querySelector('.form-error').textContent).toContain('Sincronização');
    expect(store.conversas[0].count).toBe(1);
    expect(node.querySelector('.fala.acompanhante')).toBeNull();
  });

  it('uma mensagem de risco traz para a frente os contactos de apoio', async () => {
    const { ctx } = contexto({ api: apiFalsa() });
    const node = await subir(ctx);

    expect(node.querySelector('.apoio')).toBeNull();
    const caixa = node.querySelector('textarea[name=texto]');
    caixa.value = 'Ultimamente penso em suicídio.';
    caixa.dispatchEvent(new Event('input', { bubbles: true }));
    node.querySelector('.composer button.btn.primary').click();

    await esperar(() => node.querySelector('.apoio'));
    const apoio = node.querySelector('.apoio');
    expect(apoio.textContent).toContain('111');
    expect(apoio.textContent).toContain('Hospital Psiquiátrico de Luanda');
    expect(apoio.querySelector('a[href="tel:111"]')).toBeTruthy();
  });
});

describe('conversa segura: fechar e abrir', () => {
  it('tranca, recusa a palavra-passe errada e abre com a certa', async () => {
    const api = apiFalsa('Conta-me mais.');
    const { ctx } = contexto({ api });
    const node = await subir(ctx);

    const caixa = node.querySelector('textarea[name=texto]');
    caixa.value = 'Uma memória da minha infância.';
    caixa.dispatchEvent(new Event('input', { bubbles: true }));
    node.querySelector('.composer button.btn.primary').click();
    await esperar(() => node.querySelectorAll('.fala').length === 2);

    [...node.querySelectorAll('button')].find((b) => b.textContent === 'Trancar').click();
    await esperar(() => node.querySelector('form'));
    expect(node.querySelector('[name=senha2]')).toBeNull();

    node.querySelector('[name=senha]').value = 'palavra-errada';
    node.querySelector('form').dispatchEvent(new Event('submit'));
    await esperar(() => node.querySelector('.form-error').textContent.length > 0);
    expect(node.querySelector('.form-error').textContent).toContain('Palavra-passe errada');

    node.querySelector('[name=senha]').value = 'palavra-forte';
    node.querySelector('form').dispatchEvent(new Event('submit'));
    await esperar(() => node.querySelectorAll('.fala').length === 2);
    expect(node.querySelector('.fala.minha').textContent).toContain(
      'Uma memória da minha infância.',
    );
  });

  it('a lista mostra as conversas sem revelar o que foi dito', async () => {
    const { ctx, store } = contexto({ api: apiFalsa() });
    const node = await subir(ctx);
    const caixa = node.querySelector('textarea[name=texto]');
    caixa.value = 'Segredo do poço.';
    caixa.dispatchEvent(new Event('input', { bubbles: true }));
    node.querySelector('.composer button.btn.primary').click();
    await esperar(() => store.conversas[0] && store.conversas[0].count === 2);

    [...node.querySelectorAll('button')]
      .find((b) => b.textContent === 'As minhas conversas')
      .click();
    await esperar(() => node.querySelector('.records'));
    expect(node.querySelector('.records').textContent).toContain('2 mensagens');
    expect(node.querySelector('.records').textContent).not.toContain('Segredo do poço');
  });
});
