// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../src/ui/feedback.js', () => ({
  toast: vi.fn(),
  confirmAction: vi.fn(async () => true),
  dialog: vi.fn(async () => 'x'),
}));

import { voiceInput, tipoDeFicheiro, explicarErroDeVoz } from '../../src/ui/voz.js';
import { render as renderPergunta } from '../../src/features/pergunta.js';
import { ApiError, NetworkError } from '../../src/services/api.js';

/** Gravador falso: ao parar entrega um bocado de áudio e chama `onstop`. */
class GravadorFalso {
  static isTypeSupported() {
    return true;
  }
  static ultimo = null;
  constructor(stream, opcoes = {}) {
    this.stream = stream;
    this.mimeType = opcoes.mimeType || 'audio/webm';
    this.state = 'inactive';
    GravadorFalso.ultimo = this;
  }
  start() {
    this.state = 'recording';
  }
  stop() {
    this.state = 'inactive';
    this.ondataavailable({ data: new Blob(['abc'], { type: this.mimeType }) });
    this.onstop();
  }
}

const microfone = () => ({
  getTracks: () => [{ stop: vi.fn() }],
});

beforeEach(() => {
  GravadorFalso.ultimo = null;
  globalThis.MediaRecorder = GravadorFalso;
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: vi.fn(async () => microfone()) },
  });
});

afterEach(() => {
  delete globalThis.MediaRecorder;
});

const apiFalsa = (resposta = { texto: 'A minha mãe proibiu-nos de chegar ao poço.' }) => ({
  transcribeAudio: vi.fn(async () => ({ caracteres: 40, cortado: false, ...resposta })),
});

const esperar = async (condicao) => {
  await vi.waitFor(() => {
    if (!condicao()) throw new Error('ainda não');
  });
};

describe('voz para texto', () => {
  it('grava no microfone e entrega o texto transcrito', async () => {
    const api = apiFalsa();
    const textos = [];
    const { node } = voiceInput({ api: () => api, onText: (t) => textos.push(t) });
    document.body.append(node);

    const gravar = node.querySelector('button.btn');
    gravar.click();
    await esperar(() => GravadorFalso.ultimo);
    expect(gravar.textContent).toContain('Parar');

    gravar.click();
    await esperar(() => api.transcribeAudio.mock.calls.length === 1);

    expect(api.transcribeAudio.mock.calls[0][0].mimeType).toBe('audio/webm');
    expect(api.transcribeAudio.mock.calls[0][0].audio).toBe(btoa('abc'));
    expect(textos).toEqual(['A minha mãe proibiu-nos de chegar ao poço.']);
    expect(node.querySelector('.voz-nota').textContent).toContain(
      'O texto entrou em «O que aconteceu»',
    );
    node.remove();
  });

  it('carrega um ficheiro de áudio e transcreve-o', async () => {
    const api = apiFalsa({ texto: 'Foi no quintal da avó.' });
    const textos = [];
    const { node } = voiceInput({ api: () => api, onText: (t) => textos.push(t) });
    document.body.append(node);

    const ficheiro = node.querySelector('input[type=file]');
    const fich = new File(['abc'], 'memoria.m4a', { type: '' });
    Object.defineProperty(ficheiro, 'files', { configurable: true, value: [fich] });
    ficheiro.dispatchEvent(new Event('change'));

    await esperar(() => api.transcribeAudio.mock.calls.length === 1);
    expect(api.transcribeAudio.mock.calls[0][0].mimeType).toBe('audio/mp4');
    expect(textos).toEqual(['Foi no quintal da avó.']);
    node.remove();
  });

  it('sem conta ligada explica o que falta e não chama o servidor', async () => {
    const { node } = voiceInput({ api: () => null, onText: () => {} });
    document.body.append(node);
    node.querySelector('button.btn').click();
    expect(node.querySelector('.voz-nota').textContent).toContain('Sincronização');
    expect(GravadorFalso.ultimo).toBeNull();
    node.remove();
  });

  it('um áudio sem fala avisa e não escreve nada no campo', async () => {
    const api = {
      transcribeAudio: vi.fn(async () => {
        throw new ApiError(422, 'voice_empty', 'Sem fala.');
      }),
    };
    const textos = [];
    const { node } = voiceInput({ api: () => api, onText: (t) => textos.push(t) });
    document.body.append(node);

    const ficheiro = node.querySelector('input[type=file]');
    Object.defineProperty(ficheiro, 'files', {
      configurable: true,
      value: [new File(['abc'], 'voz.mp3', { type: 'audio/mpeg' })],
    });
    ficheiro.dispatchEvent(new Event('change'));

    await esperar(() => /fala/.test(node.querySelector('.voz-nota').textContent));
    expect(textos).toEqual([]);
    node.remove();
  });

  it('traduz os erros do servidor em frases que o autor entende', () => {
    expect(explicarErroDeVoz(new ApiError(503, 'transcribe_unavailable', 'x'))).toContain(
      'transcrição configurada',
    );
    expect(explicarErroDeVoz(new ApiError(429, 'rate_limited', 'x'))).toContain('muitas');
    expect(explicarErroDeVoz(new ApiError(401, 'unauthorized', 'x'))).toContain('Sincronização');
    expect(explicarErroDeVoz(new NetworkError())).toContain('servidor');
  });

  it('reconhece o tipo do ficheiro pela extensão quando o sistema não o diz', () => {
    expect(tipoDeFicheiro({ name: 'voz.WAV', type: '' })).toBe('audio/wav');
    expect(tipoDeFicheiro({ name: 'nota.mp4', type: 'video/mp4' })).toBe('audio/mp4');
    expect(tipoDeFicheiro({ name: 'nota.ogg', type: 'audio/ogg;codecs=opus' })).toBe('audio/ogg');
    expect(tipoDeFicheiro({ name: 'nota.txt', type: 'text/plain' })).toBe('');
  });
});

describe('pergunta: o texto transcrito entra em «O que aconteceu»', () => {
  it('grava, transcreve e o autor revê o texto antes de guardar', async () => {
    const api = apiFalsa({ texto: 'A minha mãe proibiu-nos de chegar ao poço.' });
    const ctx = {
      repo: {
        profile: () => ({ fullName: 'Ana Silva', birthDate: '1950-05-10' }),
        get: () => null,
      },
      drafts: new Map(),
      sync: { api: () => api },
      onLeave: () => {},
    };
    const node = renderPergunta(ctx, new URLSearchParams(''));
    document.body.append(node);

    expect(node.querySelector('.voz')).toBeTruthy();
    const campo = node.querySelector('textarea[name=narrative]');
    expect(campo.value).toBe('');

    const ficheiro = node.querySelector('.voz input[type=file]');
    Object.defineProperty(ficheiro, 'files', {
      configurable: true,
      value: [new File(['abc'], 'lembranca.webm', { type: 'audio/webm' })],
    });
    ficheiro.dispatchEvent(new Event('change'));

    await esperar(() => campo.value.length > 0);
    expect(campo.value).toBe('A minha mãe proibiu-nos de chegar ao poço.');
    // Sem guardar nada: o texto fica no campo e no rascunho do formulário.
    expect(ctx.drafts.get('memory').narrative).toContain('proibiu-nos');
    expect(api.transcribeAudio).toHaveBeenCalledTimes(1);
    node.remove();
  });
});
