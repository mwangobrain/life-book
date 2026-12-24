// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../src/ui/feedback.js', () => ({
  toast: vi.fn(),
  confirmAction: vi.fn(async () => true),
}));

import { render } from '../../src/features/vida-digital.js';
import { confirmAction } from '../../src/ui/feedback.js';

const source = (over = {}) => ({
  id: 'vsr_1',
  tipo: 'artigo',
  titulo: 'O primeiro artigo',
  url: 'https://revista.ao/ana',
  nome: '',
  mime: '',
  estado: 'proposta',
  etapa: 'juventude',
  narrativa:
    'Publiquei o meu primeiro artigo em 2019. Escrevi sobre as ruas que conhecia. Guardei o recorte do jornal.',
  factos: {
    datas: ['2019-05-01'],
    pessoas: ['Ana Silva'],
    lugares: ['Luanda'],
    temas: ['arquitectura'],
  },
  caracteres: 420,
  preview: 'A Ana publicou...',
  criadaEm: '2026-12-24T21:00:00.000Z',
  atualizadaEm: '2026-12-24T21:00:00.000Z',
  aprovadaEm: '',
  ...over,
});

function context({ sources = [], api = {}, online = true } = {}) {
  Object.defineProperty(navigator, 'onLine', { value: online, configurable: true });
  const store = {
    vidaSearches: [],
    vidaFindings: [],
    memories: [],
  };
  const repo = {
    all: (name) => [...(store[name] || [])],
    profile: () => ({ fullName: 'Ana Silva' }),
    subscribe: () => () => {},
    async commit({ put = [], remove = [] }) {
      put.forEach(([name, record]) => {
        store[name] = (store[name] || []).filter((r) => r.id !== record.id);
        store[name].push({ ...record });
      });
      remove.forEach(([name, id]) => {
        store[name] = (store[name] || []).filter((r) => r.id !== id);
      });
    },
    blob: async () => null,
  };
  const fullApi = {
    vidaSources: vi.fn(async () => sources),
    vidaCreateSource: vi.fn(async () => ({
      source: source({ id: 'vsr_2', titulo: 'Fonte nova' }),
    })),
    vidaUpdateSource: vi.fn(async (id, body) => ({ source: source({ id, ...body }) })),
    vidaApproveSource: vi.fn(async () => ({ source: source({ estado: 'aprovada' }) })),
    vidaRejectSource: vi.fn(async () => ({ source: source({ estado: 'rejeitada' }) })),
    vidaDeleteSource: vi.fn(async () => null),
    ...api,
  };
  const ctx = {
    repo,
    sync: { api: () => (api === null ? null : fullApi) },
    onLeave: () => {},
    store,
    fullApi,
  };
  return ctx;
}

async function mount(ctx) {
  document.body.innerHTML = '<div id="toasts"></div>';
  const page = render(ctx);
  document.body.append(page);
  await settle();
  await settle();
  return page;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const byText = (page, text) =>
  [...page.querySelectorAll('button')].find((b) => b.textContent.trim() === text);

beforeEach(() => {
  confirmAction.mockClear();
  confirmAction.mockResolvedValue(true);
});

describe('vida digital — as minhas fontes', () => {
  it('sem conta ligada explica que a extração acontece no servidor', async () => {
    const ctx = context({ api: null });
    const page = await mount(ctx);
    expect(page.textContent).toContain('As minhas fontes');
    expect(page.textContent).toContain('precisam de uma conta ligada ao servidor');
    page.remove();
  });

  it('offline não tenta ler nem acrescentar fontes', async () => {
    const ctx = context({ online: false, sources: [source()] });
    const page = await mount(ctx);
    expect(ctx.fullApi.vidaSources).not.toHaveBeenCalled();
    expect(page.textContent).toContain('Estás offline');
    page.remove();
  });

  it('lista as fontes com estado e abre a proposta para edição', async () => {
    const ctx = context({ sources: [source()] });
    const page = await mount(ctx);
    expect(ctx.fullApi.vidaSources).toHaveBeenCalledTimes(1);
    expect(page.textContent).toContain('O primeiro artigo');
    expect(page.textContent).toContain('Proposta');
    expect(page.textContent).toContain('420 caracteres');
    expect(page.querySelector('textarea[name="narrativa"]').value).toContain('primeiro artigo');
    expect(page.querySelector('input[name="titulo"]').value).toBe('O primeiro artigo');
    expect(page.querySelector('select[name="etapa"]').value).toBe('juventude');
    expect(page.querySelector('input[name="factos-pessoas"]').value).toBe('Ana Silva');
    expect(byText(page, 'Aprovar')).toBeTruthy();
    expect(byText(page, 'Rejeitar')).toBeTruthy();
    page.remove();
  });

  it('acrescenta um link e mostra a proposta devolvida', async () => {
    const ctx = context({ sources: [] });
    const page = await mount(ctx);
    const form = page.querySelector('.sources-panel form');
    form.querySelector('select[name="tipo"]').value = 'artigo';
    form.querySelector('select[name="tipo"]').dispatchEvent(new Event('change', { bubbles: true }));
    const url = form.querySelector('input[name="url"]');
    expect(url.disabled).toBe(false);
    url.value = 'https://revista.ao/ana';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await settle();
    await settle();
    expect(ctx.fullApi.vidaCreateSource).toHaveBeenCalledWith({
      tipo: 'artigo',
      url: 'https://revista.ao/ana',
    });
    expect(page.textContent).toContain('Fonte nova');
    expect(page.textContent).toContain('Revê a proposta');
    page.remove();
  });

  it('recusa um endereço que não é http(s) sem chamar o servidor', async () => {
    const ctx = context({ sources: [] });
    const page = await mount(ctx);
    const form = page.querySelector('.sources-panel form');
    form.querySelector('select[name="tipo"]').value = 'perfil';
    form.querySelector('select[name="tipo"]').dispatchEvent(new Event('change', { bubbles: true }));
    form.querySelector('input[name="url"]').value = 'javascript:alert(1)';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await settle();
    expect(ctx.fullApi.vidaCreateSource).not.toHaveBeenCalled();
    expect(page.textContent).toContain('http:// ou https://');
    page.remove();
  });

  it('guardar grava a versão do utilizador e aprovar cria a memória', async () => {
    const ctx = context({ sources: [source()] });
    const page = await mount(ctx);
    const form = page.querySelector('.source-editor');
    form.querySelector('input[name="titulo"]').value = 'O recorte do jornal';
    form.querySelector('textarea[name="narrativa"]').value =
      'Corrigi esta memória à mão. Publiquei o primeiro artigo em 2019 e guardei o recorte.';
    form.querySelector('input[name="factos-pessoas"]').value = 'Ana Silva, Tio Zé';

    byText(page, 'Guardar alterações').click();
    await settle();
    await settle();
    expect(ctx.fullApi.vidaUpdateSource).toHaveBeenCalledWith(
      'vsr_1',
      expect.objectContaining({
        titulo: 'O recorte do jornal',
        etapa: 'juventude',
        factos: expect.objectContaining({ pessoas: ['Ana Silva', 'Tio Zé'] }),
      }),
    );
    expect(page.textContent).toContain('Alterações guardadas');

    ctx.fullApi.vidaApproveSource.mockResolvedValue({
      source: source({
        estado: 'aprovada',
        titulo: 'O recorte do jornal',
        narrativa:
          'Corrigi esta memória à mão. Publiquei o primeiro artigo em 2019 e guardei o recorte.',
      }),
    });
    byText(page, 'Aprovar').click();
    await settle();
    await settle();

    expect(ctx.fullApi.vidaApproveSource).toHaveBeenCalledWith('vsr_1');
    expect(ctx.store.memories).toHaveLength(1);
    expect(ctx.store.memories[0]).toMatchObject({
      id: 'm_vsr_1',
      stage: 'juventude',
      title: 'O recorte do jornal',
      source: 'https://revista.ao/ana',
    });
    expect(ctx.store.memories[0].narrative).toContain('Corrigi esta memória à mão');
    expect(page.textContent).toContain('Já está na história');
    page.remove();
  });

  it('rejeitar arquiva a fonte e não cria memória', async () => {
    const ctx = context({ sources: [source()] });
    const page = await mount(ctx);
    byText(page, 'Rejeitar').click();
    await settle();
    await settle();
    expect(confirmAction).toHaveBeenCalledTimes(1);
    expect(ctx.fullApi.vidaRejectSource).toHaveBeenCalledWith('vsr_1');
    expect(ctx.store.memories).toHaveLength(0);
    expect(page.textContent).toContain('Fora da história');
    page.remove();
  });

  it('apagar uma fonte remove-a da lista e do servidor', async () => {
    const ctx = context({ sources: [source()] });
    const page = await mount(ctx);
    byText(page, 'Apagar fonte').click();
    await settle();
    await settle();
    expect(ctx.fullApi.vidaDeleteSource).toHaveBeenCalledWith('vsr_1');
    expect(ctx.store.memories).toHaveLength(0);
    expect(page.textContent).not.toContain('O primeiro artigo');
    expect(page.textContent).toContain('Ainda não acrescentaste fontes próprias');
    page.remove();
  });
});
