// Formulário público do site: validação, preços e cliente da API (§15).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MAX_COMPROVATIVO,
  buildRequestPayload,
  bytesToBase64,
  estadoLabel,
  formatBytes,
  formatPrice,
  createClient,
  validateProof,
} from '../assets/site.js';

const VALIDOS = {
  nome: 'Ana Silva',
  email: '  Ana@Exemplo.AO ',
  telefone: '+244 923 000 111',
  pais: 'Angola',
  cidade: 'Luanda',
  packageId: 'pkg_familia',
  livroNome: 'A minha vida',
};

test('preço: o kwanza escreve-se com Kz', async () => {
  const { formatPrice } = await import('../assets/site.js');
  assert.equal(formatPrice(30000000, 'AOA'), '300\u00a0000,00 Kz');
  assert.equal(formatPrice(0, 'AOA'), 'Preço a combinar');
});

test('formulário: dados completos produzem o corpo do pedido normalizado', () => {
  const { payload, fields } = buildRequestPayload(VALIDOS);
  assert.equal(fields, undefined);
  assert.deepEqual(payload, {
    nome: 'Ana Silva',
    email: 'ana@exemplo.ao',
    telefone: '+244 923 000 111',
    pais: 'Angola',
    cidade: 'Luanda',
    packageId: 'pkg_familia',
    ciclo: 'anual',
    livroNome: 'A minha vida',
  });
  // O mensal é uma escolha explícita e vai no pedido.
  assert.equal(buildRequestPayload({ ...VALIDOS, ciclo: 'mensal' }).payload.ciclo, 'mensal');
  assert.equal(buildRequestPayload({ ...VALIDOS, ciclo: 'outra' }).payload.ciclo, 'anual');
});

test('formulário: campos em falta devolvem mensagens por campo, sem enviar', () => {
  const vazio = buildRequestPayload({});
  assert.equal(vazio.payload, undefined);
  ['nome', 'email', 'telefone', 'pais', 'cidade', 'packageId', 'livroNome'].forEach((campo) => {
    assert.ok(vazio.fields[campo], `campo ${campo} deve ser obrigatório`);
  });

  const emailErrado = buildRequestPayload({ ...VALIDOS, email: 'ana.exemplo.ao' });
  assert.ok(emailErrado.fields.email);
  const telefoneCurto = buildRequestPayload({ ...VALIDOS, telefone: '123' });
  assert.ok(telefoneCurto.fields.telefone, 'exige indicativo');
});

test('preços: cêntimos em euros, zero é «a combinar»', () => {
  assert.match(formatPrice(2500, 'EUR'), /^25,00\s€$/);
  assert.equal(formatPrice(0, 'EUR'), 'Preço a combinar');
  assert.equal(formatPrice(null, 'EUR'), 'Preço a combinar');
  assert.match(formatPrice(990, 'USD'), /9,90/);
});

test('estados do pedido em português', () => {
  assert.equal(estadoLabel('pedido'), 'Pedido recebido');
  assert.match(estadoLabel('comprovativo_recebido'), /Comprovativo recebido/);
  assert.match(estadoLabel('entregue'), /credenciais enviadas/);
  assert.equal(estadoLabel('qualquer'), 'Pedido recebido');
});

test('comprovativo: tipo, tamanho e vazio são recusados no browser', () => {
  assert.equal(validateProof(null).error, 'Escolhe um ficheiro.');
  assert.ok(validateProof({ type: 'text/plain', size: 10 }).error);
  assert.ok(validateProof({ type: 'image/png', size: MAX_COMPROVATIVO + 1 }).error);
  assert.ok(validateProof({ type: 'image/png', size: 0 }).error);
  assert.deepEqual(validateProof({ type: 'image/png', size: 10 }), { ok: true });
  assert.equal(formatBytes(MAX_COMPROVATIVO), '5.0 MB');
});

test('base64 do comprovativo é fiel aos bytes', () => {
  const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0xff, 0x00, 0x01]);
  const b64 = bytesToBase64(bytes);
  assert.equal(Buffer.from(b64, 'base64').equals(Buffer.from(bytes)), true);
  assert.equal(bytesToBase64(new Uint8Array([1, 2])), 'AQI=');
});

test('cliente: pedido, estado, recibo e comprovativo', async () => {
  const chamadas = [];
  const respostas = {
    '/public/packages': {
      packages: [
        {
          id: 'pkg_familia',
          nome: 'Família',
          descricao: 'Para quem escreve a sério.',
          gb: 5,
          precoAnualCentavos: 75000000,
          precoMensalCentavos: 6875000,
          moeda: 'AOA',
          limites: { dispositivos: 3, armazenamentoGb: 5, pesquisasVida: 10, livrosIa: 1 },
          inclui: { vidaDigital: true, livrosIa: true, ilustracao: true },
        },
      ],
    },
    '/license-requests': {
      pedido: { id: 'req_1', referencia: 'LV-2026-00001', estado: 'pedido', comprovativoRecebido: false },
      pagamento: { iban: 'AO06' },
      token: 'tok_123',
    },
    '/license-requests/req_1?token=tok_123': { pedido: { referencia: 'LV-2026-00001', estado: 'pedido' } },
    '/license-requests/req_1/comprovativo': {
      pedido: { referencia: 'LV-2026-00001', estado: 'comprovativo_recebido', comprovativoRecebido: true },
    },
  };
  const fetchFn = async (url, options = {}) => {
    const path = url.replace('https://api.exemplo.ao/api/v1', '');
    chamadas.push({ path, method: options.method || 'GET', body: options.body });
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify(respostas[path]),
    };
  };
  const client = createClient('https://api.exemplo.ao/', fetchFn);

  const pacotes = await client.packages();
  assert.equal(pacotes.packages[0].gb, 5);

  const criado = await client.createRequest(buildRequestPayload(VALIDOS).payload);
  assert.equal(criado.token, 'tok_123');
  assert.equal(chamadas[1].method, 'POST');

  const estado = await client.getRequest('req_1', 'tok_123');
  assert.equal(estado.pedido.referencia, 'LV-2026-00001');

  const recibo = client.receiptUrl('req_1', 'tok_123');
  assert.equal(recibo, 'https://api.exemplo.ao/api/v1/license-requests/req_1/recibo?token=tok_123');

  const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'prova.png', { type: 'image/png' });
  const envio = await client.uploadProof({ id: 'req_1', token: 'tok_123', file });
  assert.equal(envio.pedido.estado, 'comprovativo_recebido');
  const corpo = JSON.parse(chamadas[3].body);
  assert.equal(corpo.mimeType, 'image/png');
  assert.equal(Buffer.from(corpo.data, 'base64').length, 4);
});

test('cliente: erro do servidor chega com código e campos', async () => {
  const fetchFn = async () => ({
    ok: false,
    status: 422,
    text: async () =>
      JSON.stringify({ error: { code: 'validation_error', message: 'Confirma os dados.', details: { fields: { email: 'Email inválido.' } } } }),
  });
  const client = createClient('https://api.exemplo.ao', fetchFn);
  await assert.rejects(
    () => client.createRequest({ nome: 'Ana' }),
    (erro) => erro.code === 'validation_error' && erro.fields.email === 'Email inválido.',
  );
});
