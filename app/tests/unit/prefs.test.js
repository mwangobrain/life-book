import { describe, it, expect, beforeEach } from 'vitest';

/** Uma sessão iniciada tem de sobreviver a recarregar a página e a abrir outra janela. */
function memoryStore() {
  const map = new Map();
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

let disco;
let janela;

beforeEach(async () => {
  disco = memoryStore();
  janela = memoryStore();
  globalThis.localStorage = disco;
  globalThis.sessionStorage = janela;
});

describe('sessão do dispositivo', () => {
  it('fica guardada no armazenamento do dispositivo, não só na janela', async () => {
    const { saveSession, sessionProfile } = await import('../../src/storage/prefs.js');
    saveSession('pf_1');
    expect(sessionProfile()).toBe('pf_1');
    expect(disco.map.get('livroVivo:session')).toBe('pf_1');
    expect(janela.map.has('livroVivo:session')).toBe(false);
  });

  it('«Sair» apaga a sessão e a app pede a palavra-passe outra vez', async () => {
    const { saveSession, sessionProfile, clearSession } =
      await import('../../src/storage/prefs.js');
    saveSession('pf_1');
    clearSession();
    expect(sessionProfile()).toBe(null);
  });

  it('com o armazenamento bloqueado a app continua a abrir', async () => {
    globalThis.localStorage = {
      getItem: () => {
        throw new Error('bloqueado');
      },
      setItem: () => {
        throw new Error('bloqueado');
      },
      removeItem: () => {
        throw new Error('bloqueado');
      },
    };
    const prefs = await import('../../src/storage/prefs.js');
    expect(prefs.sessionProfile()).toBe(null);
    expect(() => prefs.saveSession('pf_1')).not.toThrow();
    expect(() => prefs.clearSession()).not.toThrow();
    expect(prefs.loadLastRoute()).toBe(null);
  });
});
