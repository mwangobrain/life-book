// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render } from '../../src/features/vida-digital.js';

const search = {
  id: 'vs_1',
  fullName: 'Ana Silva',
  context: 'arquitecta, Luanda',
  status: 'pronta',
  summary: 'Resultados públicos sobre a mesma pessoa.',
  createdAt: '2026-12-24T21:00:00.000Z',
  updatedAt: '2026-12-24T21:00:00.000Z',
};

const finding = {
  id: 'vf_1',
  searchId: 'vs_1',
  tipo: 'noticia',
  titulo: 'Ana Silva vence prémio',
  url: 'https://jornal.ao/ana',
  fonte: 'jornal.ao',
  dominio: 'jornal.ao',
  dataPublicacao: '2025-03-04T10:00:00.000Z',
  resumo: 'Notícia sobre o prémio.',
  imagemUrl: '',
  veredicto: '',
  marcadoEm: '',
  updatedAt: '2026-12-24T21:00:00.000Z',
};

function context({ searches = [], findings = [], api = null, online = true } = {}) {
  Object.defineProperty(navigator, 'onLine', { value: online, configurable: true });
  const store = {
    vidaSearches: searches.map((r) => ({ ...r })),
    vidaFindings: findings.map((r) => ({ ...r })),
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
  return { repo, sync: { api: () => api }, onLeave: () => {}, store };
}

function mount(ctx) {
  const page = render(ctx);
  document.body.append(page);
  return page;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('vida digital — ecrã', () => {
  it('sem conta ligada explica o que falta e não deixa pesquisar', () => {
    document.body.innerHTML = '<div id="toasts"></div>';
    const page = mount(context({ api: null }));
    expect(page.textContent).toContain('A pesquisa automática precisa de uma conta ligada');
    expect(page.querySelector('form')).not.toBeNull();
    expect(page.querySelector('input[name="nome"]').value).toBe('Ana Silva');
    expect(page.querySelector('input[name="consent"]')).not.toBeNull();
    page.remove();
  });

  it('offline mostra o guardado e avisa que não há pesquisa nova', () => {
    document.body.innerHTML = '<div id="toasts"></div>';
    const page = mount(
      context({ api: {}, online: false, searches: [search], findings: [finding] }),
    );
    expect(page.textContent).toContain('Estás offline');
    expect(page.textContent).toContain('Ana Silva');
    expect(page.textContent).toContain('1 achado');
    page.remove();
  });

  it('online mostra a lista de pesquisas anteriores', () => {
    document.body.innerHTML = '<div id="toasts"></div>';
    const page = mount(context({ api: {}, searches: [search], findings: [finding] }));
    expect(page.textContent).toContain('Pesquisas anteriores');
    expect(page.textContent).toContain('1 por marcar');
    page.remove();
  });
});

describe('vida digital — pesquisar e marcar', () => {
  it('pesquisa, guarda os achados e deixa marcá-los', async () => {
    document.body.innerHTML = '<div id="toasts"></div>';
    const api = {
      vidaSearch: vi.fn(async () => ({
        search: { ...search, id: 'vs_2' },
        findings: [{ ...finding, id: 'vf_2', searchId: 'vs_2' }],
        discarded: 2,
      })),
      vidaSetVerdict: vi.fn(async () => ({})),
      vidaSearchOne: vi.fn(async () => ({ findings: [] })),
    };
    const ctx = context({ api });
    const page = mount(ctx);
    const formElement = page.querySelector('form');
    formElement.querySelector('input[name="consent"]').checked = true;
    formElement.querySelector('input[name="cidade"]').value = 'Luanda';

    formElement.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await settle();
    await settle();

    expect(api.vidaSearch).toHaveBeenCalledTimes(1);
    expect(api.vidaSearch.mock.calls[0][0]).toMatchObject({
      fullName: 'Ana Silva',
      context: 'Luanda',
    });
    expect(ctx.store.vidaSearches.map((s) => s.id)).toContain('vs_2');
    expect(ctx.store.vidaFindings.map((f) => f.id)).toContain('vf_2');
    expect(page.textContent).toContain('Notícias (1)');
    expect(page.textContent).toContain('1 por marcar');

    const verdadeiro = [...page.querySelectorAll('button[aria-pressed]')].find(
      (b) => b.textContent === 'Verdadeiro',
    );
    verdadeiro.click();
    await settle();

    expect(ctx.store.vidaFindings[0].veredicto).toBe('verdadeiro');
    expect(api.vidaSetVerdict).toHaveBeenCalledWith('vf_2', 'verdadeiro');
    // A contagem e o filtro acompanham a marcação.
    expect(page.textContent).toContain('0 por marcar');
    expect(page.textContent).toContain('1 verdadeiros');
    page.remove();
  });

  it('recusa pesquisar sem o consentimento marcado', async () => {
    document.body.innerHTML = '<div id="toasts"></div>';
    const api = { vidaSearch: vi.fn() };
    const page = mount(context({ api }));
    const formElement = page.querySelector('form');
    formElement.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await settle();
    expect(api.vidaSearch).not.toHaveBeenCalled();
    expect(page.textContent).toContain('confirmação de consentimento');
    page.remove();
  });
});
