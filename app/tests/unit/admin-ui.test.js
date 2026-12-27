// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../src/ui/feedback.js', () => ({
  toast: vi.fn(),
  confirmAction: vi.fn(async () => true),
  dialog: vi.fn(async () => null),
}));

import {
  render,
  estadoLabel,
  formatBytes,
  percentagem,
  precoParaCentavos,
  centavosParaPreco,
} from '../../src/features/admin.js';
import { confirmAction, dialog } from '../../src/ui/feedback.js';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const pedido = (over = {}) => ({
  id: 'req_1',
  referencia: 'LV-2026-00001',
  nome: 'Ana Silva',
  email: 'ana@exemplo.ao',
  telefone: '+244 923 000 111',
  pais: 'Angola',
  cidade: 'Luanda',
  pacote: { id: 'pkg_5gb', nome: 'Família', gb: 5 },
  livro: 'A minha vida',
  estado: 'comprovativo_recebido',
  comprovativo: { recebidoEm: '2026-12-25T09:00:00.000Z', bytes: 1024, mime: 'image/png' },
  criadoEm: '2026-12-24T10:00:00.000Z',
  notaRecusa: null,
  entrega: { estado: 'nao_aplicavel', em: null, mensagem: null },
  ...over,
});

function fakeApi(over = {}) {
  return {
    adminRequests: vi.fn(async () => ({ total: 1, requests: [pedido()] })),
    adminRequest: vi.fn(async (id) => pedido({ id })),
    adminApprove: vi.fn(async () => ({
      pedido: pedido({ estado: 'entregue' }),
      conta: { id: 'usr_1', quotaBytes: 5 * 1024 ** 3 },
      licenca: { id: 'lic_1', codigo: null },
      entrega: { email: 'enviado', mensagem: null },
    })),
    adminPay: vi.fn(async () => pedido({ estado: 'pago' })),
    adminReject: vi.fn(async (id, nota) => pedido({ estado: 'recusado', notaRecusa: nota })),
    adminPackages: vi.fn(async () => [
      {
        id: 'pkg_essencial',
        nome: 'Essencial',
        gb: 1,
        precoAnualCentavos: 0,
        precoMensalCentavos: 0,
        moeda: 'AOA',
        ativo: true,
      },
      {
        id: 'pkg_familia',
        nome: 'Família',
        gb: 5,
        precoAnualCentavos: 2500,
        precoMensalCentavos: 229,
        moeda: 'EUR',
        ativo: true,
      },
    ]),
    adminCreatePackage: vi.fn(async (body) => ({ id: 'pkg_novo', ...body })),
    adminUpdatePackage: vi.fn(async (id, body) => ({ id, ...body })),
    adminDeletePackage: vi.fn(async () => null),
    adminAccounts: vi.fn(async () => ({
      total: 1,
      accounts: [
        {
          id: 'usr_1',
          email: 'ana@exemplo.ao',
          nome: 'Ana Silva',
          quotaBytes: 5 * 1024 ** 3,
          consumoBytes: 4.8 * 1024 ** 3,
          pacoteGb: 5,
          licenseId: 'lic_1',
        },
      ],
    })),
    adminSetQuota: vi.fn(async (id, quotaBytes) => ({ id, quotaBytes })),
    adminResetPassword: vi.fn(async () => ({ entrega: { email: 'enviado', mensagem: null } })),
    adminSettings: vi.fn(async () => ({
      pagamento: { iban: 'AO06', entidade: '', titular: '', nota: '' },
      referencia: { prefixo: 'LV' },
    })),
    adminUpdateSettings: vi.fn(async (body) => ({
      pagamento: body.pagamento,
      referencia: { prefixo: body.referencia.prefixo },
    })),
    adminAudit: vi.fn(async () => ({ total: 1, entries: [] })),
    adminProof: vi.fn(async () => new Blob()),
    ...over,
  };
}

function context({ sessao = true, api = fakeApi() } = {}) {
  return {
    repo: {
      device: vi.fn(async (nome) =>
        nome === 'admin'
          ? sessao
            ? {
                baseUrl: 'https://api.exemplo.ao',
                tokens: { accessToken: 'a', refreshToken: 'r' },
                email: 'admin@exemplo.ao',
              }
            : null
          : null,
      ),
      setDevice: vi.fn(async () => {}),
      subscribe: () => () => {},
    },
    adminApi: sessao ? api : null,
    adminEmail: 'admin@exemplo.ao',
    sync: { config: () => null },
    onLeave: () => {},
    api,
  };
}

async function mount(ctx) {
  document.body.innerHTML = '<div id="toasts"></div>';
  const page = await render(ctx);
  document.body.append(page);
  await settle();
  await settle();
  return page;
}

const byText = (page, text) =>
  [...page.querySelectorAll('button, a')].find((b) => b.textContent.trim() === text);

beforeEach(() => {
  confirmAction.mockClear();
  confirmAction.mockResolvedValue(true);
  dialog.mockClear();
});

describe('administração — entrada', () => {
  it('sem sessão mostra o formulário de entrada e pede o endereço do servidor', async () => {
    const ctx = context({ sessao: false });
    const page = await mount(ctx);
    expect(page.textContent).toContain('Administração');
    expect(page.querySelector('input[name="server"]')).toBeTruthy();
    expect(page.querySelector('input[name="email"]')).toBeTruthy();
    expect(page.querySelector('input[name="password"]').type).toBe('password');
    page.remove();
  });

  it('com sessão guardada abre nos pedidos e mostra o estado em português', async () => {
    const ctx = context();
    const page = await mount(ctx);
    expect(ctx.api.adminRequests).toHaveBeenCalled();
    expect(page.textContent).toContain('LV-2026-00001');
    expect(page.textContent).toContain('Comprovativo recebido');
    expect(page.textContent).toContain('Família · 5 GB');
    expect(page.textContent).toContain('Só metadados');
    page.remove();
  });
});

describe('administração — pedidos', () => {
  it('abre o pedido e aprova, criando conta e código', async () => {
    let atual = pedido();
    const api = fakeApi({
      adminRequest: vi.fn(async (id) => ({ ...atual, id })),
      adminApprove: vi.fn(async () => {
        atual = pedido({
          estado: 'entregue',
          entrega: { estado: 'enviado', em: '2026-12-25T10:00:00.000Z', mensagem: null },
        });
        return {
          pedido: atual,
          conta: { id: 'usr_1', quotaBytes: 5 * 1024 ** 3 },
          licenca: { id: 'lic_1', codigo: null },
          entrega: { email: 'enviado', mensagem: null },
        };
      }),
    });
    const ctx = context({ api });
    const page = await mount(ctx);
    byText(page, 'Abrir').click();
    await settle();
    await settle();
    expect(page.textContent).toContain('ana@exemplo.ao');

    byText(page, 'Aprovar').click();
    await settle();
    await settle();
    expect(confirmAction).toHaveBeenCalled();
    expect(ctx.api.adminApprove).toHaveBeenCalledWith('req_1');
    expect(page.textContent).toContain('Entregue');
    page.remove();
  });

  it('recusa com nota guardada no pedido', async () => {
    dialog.mockImplementationOnce(async () => 'Comprovativo ilegível.');
    const ctx = context();
    const page = await mount(ctx);
    byText(page, 'Abrir').click();
    await settle();
    await settle();
    byText(page, 'Recusar').click();
    await settle();
    await settle();
    expect(ctx.api.adminReject).toHaveBeenCalledWith('req_1', 'Comprovativo ilegível.');
    page.remove();
  });

  it('filtra por estado e procura pela referência', async () => {
    const ctx = context();
    const page = await mount(ctx);
    const select = page.querySelector('select#filtro-estado');
    select.value = 'pago';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(ctx.api.adminRequests).toHaveBeenLastCalledWith('?estado=pago');

    const busca = page.querySelector('input#filtro-q');
    busca.value = 'LV-2026-00001';
    busca.dispatchEvent(new Event('input', { bubbles: true }));
    busca.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(ctx.api.adminRequests).toHaveBeenLastCalledWith('?estado=pago&q=LV-2026-00001');
    page.remove();
  });

  it('sem SMTP mostra a mensagem pronta para o admin copiar', async () => {
    const ctx = context({
      api: fakeApi({
        adminApprove: vi.fn(async () => ({
          pedido: pedido({ estado: 'aprovado' }),
          conta: { id: 'usr_1', quotaBytes: 5 * 1024 ** 3 },
          licenca: { id: 'lic_1', codigo: 'LV2.abc.def' },
          entrega: { email: 'por_enviar', mensagem: 'Credenciais: palavra-passe ABCD-EFGH' },
        })),
      }),
    });
    dialog.mockImplementationOnce(async (titulo, build) => {
      // Simula o diálogo da entrega por enviar: fecha de imediato.
      build(() => {});
      return null;
    });
    const page = await mount(ctx);
    byText(page, 'Abrir').click();
    await settle();
    await settle();
    byText(page, 'Aprovar').click();
    await settle();
    await settle();
    expect(dialog).toHaveBeenCalledWith('Entrega por enviar', expect.any(Function));
    page.remove();
  });
});

describe('administração — pacotes e contas', () => {
  it('lista pacotes com preço e cria um novo a partir de euros', async () => {
    const ctx = context();
    const page = await mount(ctx);
    byText(page, 'Pacotes').click();
    await settle();
    await settle();
    expect(page.textContent).toContain('Essencial');
    expect(page.textContent).toContain('A combinar');
    expect(page.textContent).toContain('25,00 EUR');

    const formNovo = page.querySelector('form.sheet');
    formNovo.querySelector('input[name="nome"]').value = 'Família grande';
    formNovo.querySelector('input[name="gb"]').value = '20';
    formNovo.querySelector('input[name="preco"]').value = '99,90';
    formNovo.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await settle();
    await settle();
    expect(ctx.api.adminCreatePackage).toHaveBeenCalledWith({
      nome: 'Família grande',
      gb: 20,
      precoAnualCentavos: 9990,
      moeda: 'AOA',
      ativo: true,
    });
    page.remove();
  });

  it('mostra o consumo das contas e marca as que estão cheias', async () => {
    const ctx = context();
    const page = await mount(ctx);
    byText(page, 'Contas').click();
    await settle();
    await settle();
    expect(page.textContent).toContain('ana@exemplo.ao');
    expect(page.textContent).toContain('4.80 GB');
    expect(page.textContent).toContain('96%');
    expect(page.textContent).toContain('Cheio');
    page.remove();
  });

  it('repõe a palavra-passe de uma conta', async () => {
    const ctx = context();
    const page = await mount(ctx);
    byText(page, 'Contas').click();
    await settle();
    await settle();
    byText(page, 'Repor palavra-passe').click();
    await settle();
    expect(ctx.api.adminResetPassword).toHaveBeenCalledWith('usr_1');
    page.remove();
  });

  it('guarda os dados de pagamento e o prefixo da referência', async () => {
    const ctx = context();
    const page = await mount(ctx);
    byText(page, 'Definições').click();
    await settle();
    await settle();
    const formulario = page.querySelector('form.sheet');
    formulario.querySelector('input[name="iban"]').value = 'PT50 0002';
    formulario.querySelector('input[name="titular"]').value = 'Livro Vivo Lda.';
    formulario.querySelector('input[name="prefixo"]').value = 'LIV';
    formulario.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await settle();
    await settle();
    expect(ctx.api.adminUpdateSettings).toHaveBeenCalledWith({
      pagamento: { iban: 'PT50 0002', entidade: '', titular: 'Livro Vivo Lda.', nota: '' },
      referencia: { prefixo: 'LIV' },
    });
    expect(page.textContent).toContain('LIV-ANO-SEQUÊNCIA');
    page.remove();
  });
});

describe('administração — formatação', () => {
  it('estados, bytes e percentagens legíveis', () => {
    expect(estadoLabel('comprovativo_recebido')).toBe('Comprovativo recebido');
    expect(estadoLabel('entregue')).toBe('Entregue');
    expect(formatBytes(0)).toBe('0 MB');
    expect(formatBytes(512)).toBe('1 KB');
    expect(formatBytes(1024 * 1024 * 2.5)).toBe('2.5 MB');
    expect(formatBytes(5 * 1024 ** 3)).toBe('5.00 GB');
    expect(percentagem(500, 1000)).toBe(50);
    expect(percentagem(1234, 1000)).toBe(100);
    expect(percentagem(0, null)).toBe(null);
  });

  it('preços em euros convertem para cêntimos e voltam', () => {
    expect(precoParaCentavos('25,00')).toBe(2500);
    expect(precoParaCentavos('99.90')).toBe(9990);
    expect(precoParaCentavos('')).toBe(0);
    expect(precoParaCentavos('abc')).toBe(0);
    expect(centavosParaPreco(2500)).toBe('25,00');
  });
});
