// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { followUpPanel, explicarErroDeSeguimento } from '../../src/ui/seguimento.js';
import { ApiError, NetworkError } from '../../src/services/api.js';

const botao = (raiz, texto) =>
  [...raiz.querySelectorAll('button')].find((b) => b.textContent === texto);

function montar(api, texto = 'O meu pai trouxe a bicicleta de Benguela e eu caí no primeiro dia.') {
  const painel = followUpPanel({
    api: () => api,
    contexto: () => ({ texto, titulo: 'A bicicleta', etapa: 'Infância', pergunta: 'Conta-me.' }),
  });
  document.body.append(painel.node);
  return painel;
}

beforeEach(() => {
  document.body.replaceChildren();
  vi.clearAllMocks();
});

describe('perguntas de seguimento', () => {
  it('mostra as perguntas que vieram do servidor', async () => {
    const followUps = vi.fn(async () => ({
      perguntas: ['Quem estava contigo?', 'O que se ouvia?'],
    }));
    const painel = montar({ followUps });
    expect(painel.node.querySelector('.seguimento').hidden).toBe(true);
    botao(painel.node, 'Ajuda-me a lembrar mais').click();
    await vi.waitFor(() => expect(followUps).toHaveBeenCalledTimes(1));
    await vi.waitFor(() =>
      expect(painel.node.querySelectorAll('.perguntas-seguimento li')).toHaveLength(2),
    );
    const chamada = followUps.mock.calls[0][0];
    expect(chamada.titulo).toBe('A bicicleta');
    expect(chamada.etapa).toBe('Infância');
    expect(chamada.texto).toContain('Benguela');
  });

  it('não chama o servidor quando o campo está vazio', async () => {
    const followUps = vi.fn();
    const painel = montar({ followUps }, '   ');
    botao(painel.node, 'Ajuda-me a lembrar mais').click();
    await vi.waitFor(() =>
      expect(painel.node.querySelector('.seguimento-estado').textContent).toMatch(
        /Escreve ou dita/,
      ),
    );
    expect(followUps).not.toHaveBeenCalled();
  });

  it('sem conta ligada diz o que falta e não rebenta', async () => {
    const painel = montar(null);
    botao(painel.node, 'Ajuda-me a lembrar mais').click();
    await vi.waitFor(() =>
      expect(painel.node.querySelector('.seguimento-estado').textContent).toMatch(/Liga a conta/),
    );
  });

  it('um erro do servidor vira uma frase que o autor entende', async () => {
    const painel = montar({
      followUps: vi.fn(async () => {
        throw new ApiError(503, 'follow_up_unavailable', 'x');
      }),
    });
    botao(painel.node, 'Ajuda-me a lembrar mais').click();
    await vi.waitFor(() =>
      expect(painel.node.querySelector('.seguimento-estado').textContent).toMatch(
        /ainda não estão configuradas/,
      ),
    );
    expect(botao(painel.node, 'Outras perguntas').disabled).toBe(false);
  });

  it('«Outras perguntas» volta a pedir', async () => {
    const followUps = vi.fn(async () => ({ perguntas: ['E depois?'] }));
    const painel = montar({ followUps });
    botao(painel.node, 'Ajuda-me a lembrar mais').click();
    await vi.waitFor(() => expect(followUps).toHaveBeenCalledTimes(1));
    botao(painel.node, 'Outras perguntas').click();
    await vi.waitFor(() => expect(followUps).toHaveBeenCalledTimes(2));
  });

  it('limpar esconde o bloco e esquece a resposta que chegar depois', async () => {
    let resolver;
    const followUps = vi.fn(
      () =>
        new Promise((resolve) => {
          resolver = resolve;
        }),
    );
    const painel = montar({ followUps });
    botao(painel.node, 'Ajuda-me a lembrar mais').click();
    await vi.waitFor(() => expect(followUps).toHaveBeenCalledTimes(1));
    painel.limpar();
    resolver({ perguntas: ['Cheguei tarde?'] });
    await new Promise((r) => setTimeout(r, 10));
    expect(painel.node.querySelectorAll('.perguntas-seguimento li')).toHaveLength(0);
    expect(painel.node.querySelector('.seguimento').hidden).toBe(true);
  });
});

describe('explicarErroDeSeguimento', () => {
  it('traduz os casos que o servidor pode devolver', () => {
    expect(explicarErroDeSeguimento(new ApiError(422, 'validation_error', 'x'))).toMatch(
      /Conta um pouco mais/,
    );
    expect(explicarErroDeSeguimento(new ApiError(402, 'plan_limit', 'Chegaste ao limite.'))).toBe(
      'Chegaste ao limite.',
    );
    expect(explicarErroDeSeguimento(new ApiError(429, 'rate_limited', 'x'))).toMatch(
      /muitos pedidos/,
    );
    expect(explicarErroDeSeguimento(new NetworkError())).toMatch(/falar com o servidor/);
  });
});
