// Ilustração de uma memória (§20): o texto da memória é o prompt da imagem.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, registerUser } from './helpers.js';
import { ESTILOS, promptDeIlustracao } from '../src/ilustrar/index.js';
import { ProviderError } from '../src/vida/providers.js';

/** Desenhador falso: guarda os prompts e devolve uma imagem minúscula. */
const fakeDesenhador = () => {
  const prompts = [];
  return {
    prompts,
    async desenhar({ prompt }) {
      prompts.push(prompt);
      return { base64: 'aW1hZ2VtLWZha2U=', mimeType: 'image/png' };
    },
  };
};

test('Ilustração: o texto da memória chega ao modelo como prompt', async () => {
  const desenhador = fakeDesenhador();
  const srv = await startTestServer({ ilustrarProviders: { desenhar: desenhador.desenhar } });
  try {
    const user = await registerUser(srv);
    const memoria =
      'A tarde em que o meu pai me levou ao poço do quintal, com o balde a bater na pedra.';
    const res = await srv.request('POST', '/illustrate', {
      token: user.accessToken,
      body: { texto: memoria, estilo: 'aguarela' },
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.image, 'aW1hZ2VtLWZha2U=');
    assert.equal(res.body.mimeType, 'image/png');

    assert.equal(desenhador.prompts.length, 1);
    const prompt = desenhador.prompts[0];
    assert.ok(prompt.includes(memoria));
    assert.ok(prompt.includes(ESTILOS.aguarela));
    assert.ok(prompt.includes('sem texto, letras'));
  } finally {
    await srv.stop();
  }
});

test('Ilustração: sem estilo escolhe a ilustração; estilo inventado é recusado', async () => {
  const desenhador = fakeDesenhador();
  const srv = await startTestServer({ ilustrarProviders: { desenhar: desenhador.desenhar } });
  try {
    const user = await registerUser(srv);
    const ok = await srv.request('POST', '/illustrate', {
      token: user.accessToken,
      body: { texto: 'O cheiro do café na cozinha da minha avó, antes de todos acordarem.' },
    });
    assert.equal(ok.status, 200);
    assert.ok(desenhador.prompts[0].includes(ESTILOS.ilustracao));

    const mau = await srv.request('POST', '/illustrate', {
      token: user.accessToken,
      body: { texto: 'O cheiro do café na cozinha da minha avó, antes de todos acordarem.', estilo: 'neon' },
    });
    assert.equal(mau.status, 422);
  } finally {
    await srv.stop();
  }
});

test('Ilustração: texto curto, texto enorme e falta de sessão', async () => {
  const desenhador = fakeDesenhador();
  const srv = await startTestServer({ ilustrarProviders: { desenhar: desenhador.desenhar } });
  try {
    const user = await registerUser(srv);
    const curto = await srv.request('POST', '/illustrate', {
      token: user.accessToken,
      body: { texto: 'o poço' },
    });
    assert.equal(curto.status, 422);

    const enorme = await srv.request('POST', '/illustrate', {
      token: user.accessToken,
      body: { texto: 'a'.repeat(2001) },
    });
    assert.equal(enorme.status, 422);

    const anonimo = await srv.request('POST', '/illustrate', { body: { texto: 'a'.repeat(50) } });
    assert.equal(anonimo.status, 401);
    assert.equal(desenhador.prompts.length, 0);
  } finally {
    await srv.stop();
  }
});

test('Ilustração: sem chave do Gemini a rota diz o que falta', async () => {
  const srv = await startTestServer({ geminiApiKey: '' });
  try {
    const user = await registerUser(srv);
    const res = await srv.request('POST', '/illustrate', {
      token: user.accessToken,
      body: { texto: 'A primeira bicicleta, azul, com o selim alto de mais para mim.' },
    });
    assert.equal(res.status, 503);
    assert.equal(res.body.error.code, 'illustrate_unavailable');
  } finally {
    await srv.stop();
  }
});

test('Ilustração: quota do fornecedor não é apresentada como falha passageira', async () => {
  const srv = await startTestServer({
    ilustrarProviders: {
      desenhar: async () => {
        throw new ProviderError('http', 429, 'quota do modelo de imagens');
      },
    },
  });
  try {
    const user = await registerUser(srv);
    const res = await srv.request('POST', '/illustrate', {
      token: user.accessToken,
      body: { texto: 'A bicicleta azul que aprendi a andar sem rodinhas, no quintal de trás.' },
    });
    assert.equal(res.status, 503);
    assert.equal(res.body.error.code, 'illustrate_quota');
  } finally {
    await srv.stop();
  }
});

test('Ilustração: a instrução mantém o texto entre aspas e pede uma cena sem letras', () => {
  const prompt = promptDeIlustracao({ texto: '  o quintal ao fim da tarde  ', estilo: 'fotografia' });
  assert.ok(prompt.includes('"o quintal ao fim da tarde"'));
  assert.ok(prompt.includes(ESTILOS.fotografia));
  assert.ok(prompt.includes('sem rostos reconhecíveis'));
});
