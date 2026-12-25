import { describe, it, expect } from 'vitest';
import {
  APOIO,
  MAX_MENSAGENS,
  abrirConversa,
  acrescentar,
  conversaEmRisco,
  novaConversa,
  paraEnviar,
  riscoNaMensagem,
  resumo,
  selarConversa,
} from '../../src/core/conversa.js';
import { WrongPasswordError } from '../../src/core/crypto.js';
import { cleanRecord } from '../../src/core/schema.js';

// Custo baixo nos testes: o envelope é o mesmo, só a derivação é mais rápida.
const BARATO = 1000;

const conversaCom = (...textos) => {
  let conversa = novaConversa(new Date('2026-12-25T10:00:00.000Z'));
  textos.forEach((texto, i) => {
    conversa = acrescentar(
      conversa,
      i % 2 ? 'acompanhante' : 'utilizador',
      texto,
      new Date(`2026-12-25T10:0${i + 1}:00.000Z`),
    );
  });
  return conversa;
};

describe('conversa segura: sinais de risco', () => {
  it('reconhece frases de risco em português e ignora o resto', () => {
    expect(riscoNaMensagem('Hoje apetece-me desaparecer para sempre')).toBe(true);
    expect(riscoNaMensagem('Já pensei em suicídio')).toBe(true);
    expect(riscoNaMensagem('Quero morrer')).toBe(true);
    expect(riscoNaMensagem('Sinto que não quero viver assim')).toBe(true);
    expect(riscoNaMensagem('Fui ao médico e estou melhor')).toBe(false);
    expect(riscoNaMensagem('Queria desaparecer daquela festa')).toBe(false);
    expect(riscoNaMensagem('')).toBe(false);
  });

  it('a conversa inteira fica marcada quando alguma mensagem da pessoa é de risco', () => {
    expect(
      conversaEmRisco(conversaCom('Está tudo bem.', 'Ainda bem.', 'Quero morrer').mensagens),
    ).toBe(true);
    // Uma frase do acompanhante não conta para marcar a conversa.
    expect(conversaEmRisco(conversaCom('Está tudo bem.', 'Falas de suicídio?').mensagens)).toBe(
      false,
    );
  });

  it('o apoio imediato traz números de emergência reais', () => {
    const numeros = APOIO.linhas.map(([, numero]) => numero);
    expect(numeros).toContain('111');
    expect(numeros).toContain('112');
    expect(APOIO.titulo).toMatch(/fazer-te mal/);
  });
});

describe('conversa segura: o envelope', () => {
  it('guarda o registo sem uma única palavra do que foi dito', async () => {
    const conversa = conversaCom(
      'Perdi o meu pai em outubro.',
      'Lamento muito. Como têm sido os dias?',
    );
    const row = await selarConversa(
      conversa,
      'palavra-forte',
      new Date('2026-12-25T11:00:00.000Z'),
      BARATO,
    );

    const serializado = JSON.stringify(row);
    expect(serializado).not.toContain('outubro');
    expect(serializado).not.toContain('Perdi o meu pai');
    expect(row.count).toBe(2);
    expect(row.lastAt).toBe('2026-12-25T10:02:00.000Z');
    expect(row.envelope.alg).toBe('PBKDF2-SHA256/AES-256-GCM');
    // O registo passa na validação que a cópia e a sincronização usam.
    expect(cleanRecord('conversas', row)).toEqual(row);
    expect(resumo(row)).toEqual({
      id: conversa.id,
      createdAt: '2026-12-25T10:00:00.000Z',
      lastAt: '2026-12-25T10:02:00.000Z',
      count: 2,
    });
  });

  it('abre com a palavra-passe certa e recusa a errada', async () => {
    const conversa = conversaCom('Primeira mensagem.', 'Resposta do acompanhante.');
    const row = await selarConversa(conversa, 'palavra-forte', new Date(), BARATO);
    const aberta = await abrirConversa(row, 'palavra-forte');
    expect(aberta.mensagens).toHaveLength(2);
    expect(aberta.mensagens[0].texto).toBe('Primeira mensagem.');
    await expect(abrirConversa(row, 'outra-palavra')).rejects.toBeInstanceOf(WrongPasswordError);
  });

  it('não abre se o registo for alterado por fora', async () => {
    const conversa = conversaCom('Uma mensagem.');
    const row = await selarConversa(conversa, 'palavra-forte', new Date(), BARATO);
    const adulterado = { ...row, createdAt: '2020-01-01T00:00:00.000Z' };
    await expect(abrirConversa(adulterado, 'palavra-forte')).rejects.toBeInstanceOf(
      WrongPasswordError,
    );
  });

  it('cada mensagem nova volta a selar tudo e muda o registo', async () => {
    let conversa = novaConversa(new Date('2026-12-25T09:00:00.000Z'));
    const primeiro = await selarConversa(conversa, 'palavra-forte', new Date(), BARATO);
    conversa = acrescentar(conversa, 'utilizador', 'Olá.', new Date('2026-12-25T09:05:00.000Z'));
    const segundo = await selarConversa(conversa, 'palavra-forte', new Date(), BARATO);
    expect(segundo.envelope.ct).not.toBe(primeiro.envelope.ct);
    expect(segundo.count).toBe(1);
    const aberta = await abrirConversa(segundo, 'palavra-forte');
    expect(aberta.mensagens.map((m) => m.texto)).toEqual(['Olá.']);
  });

  it('mensagens vazias não entram e a conversa vai ao servidor só com papel e texto', () => {
    const conversa = novaConversa();
    expect(() => acrescentar(conversa, 'utilizador', '   ')).toThrow(/Escreve/);
    const cheia = conversaCom('Olá.', 'Boa noite.');
    expect(paraEnviar(cheia)).toEqual([
      { papel: 'utilizador', texto: 'Olá.' },
      { papel: 'acompanhante', texto: 'Boa noite.' },
    ]);
    expect(MAX_MENSAGENS).toBe(60);
  });
});
