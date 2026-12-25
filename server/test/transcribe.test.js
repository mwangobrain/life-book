import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, registerUser } from './helpers.js';
import { ProviderError } from '../src/vida/providers.js';

// Um segundo de silêncio em base64 — chega para o corpo do pedido.
const AUDIO = Buffer.alloc(2048, 1).toString('base64');

const fakeTranscribe = (over = {}) => {
  const calls = [];
  const fn = async ({ audioBase64, mimeType }) => {
    calls.push({ audioBase64, mimeType });
    if (over.erro) throw over.erro;
    return over.texto !== undefined ? over.texto : 'A minha mãe proibiu-nos de chegar ao poço.';
  };
  fn.calls = calls;
  return fn;
};

const pedir = (srv, token, body = {}, headers = {}) =>
  srv.request('POST', '/transcribe', {
    token,
    body: { audio: AUDIO, mimeType: 'audio/webm', ...body },
    headers,
  });

test('Voz: sem sessão não transcreve', async () => {
  const srv = await startTestServer({ vozProviders: { transcribe: fakeTranscribe() } });
  try {
    const res = await pedir(srv, undefined);
    assert.equal(res.status, 401);
    assert.equal(res.body.error.code, 'unauthorized');
  } finally {
    await srv.stop();
  }
});

test('Voz: gravação transcrita para texto, sem formato no mimeType', async () => {
  const transcribe = fakeTranscribe();
  const srv = await startTestServer({ vozProviders: { transcribe } });
  try {
    const user = await registerUser(srv);
    const res = await pedir(srv, user.accessToken, {
      mimeType: 'audio/webm;codecs=opus',
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.texto, 'A minha mãe proibiu-nos de chegar ao poço.');
    assert.equal(res.body.caracteres, res.body.texto.length);
    assert.equal(res.body.cortado, false);
    assert.equal(transcribe.calls.length, 1);
    assert.equal(transcribe.calls[0].mimeType, 'audio/webm');
    assert.equal(transcribe.calls[0].audioBase64, AUDIO);
  } finally {
    await srv.stop();
  }
});

test('Voz: aceita o prefixo data: de um ficheiro escolhido', async () => {
  const transcribe = fakeTranscribe();
  const srv = await startTestServer({ vozProviders: { transcribe } });
  try {
    const user = await registerUser(srv);
    const res = await pedir(srv, user.accessToken, {
      audio: `data:audio/mpeg;base64,${AUDIO}`,
      mimeType: 'audio/mpeg',
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(transcribe.calls[0].audioBase64, AUDIO);
  } finally {
    await srv.stop();
  }
});

test('Voz: formatos, corpo e tamanho são verificados antes de chamar o Gemini', async () => {
  const transcribe = fakeTranscribe();
  const srv = await startTestServer({ vozProviders: { transcribe } });
  try {
    const user = await registerUser(srv);
    const formato = await pedir(srv, user.accessToken, { mimeType: 'texto/plain' });
    assert.equal(formato.status, 422);
    assert.equal(formato.body.error.code, 'validation_error');

    const vazio = await pedir(srv, user.accessToken, { audio: '' });
    assert.equal(vazio.status, 422);

    const lixo = await pedir(srv, user.accessToken, { audio: 'não-é-base64!' });
    assert.equal(lixo.status, 422);

    const grande = AUDIO.repeat(30000);
    const pesado = await pedir(srv, user.accessToken, { audio: grande });
    assert.equal(pesado.status, 413);
    assert.equal(pesado.body.error.code, 'payload_too_large');

    assert.equal(transcribe.calls.length, 0, 'nada chegou ao fornecedor');
  } finally {
    await srv.stop();
  }
});

test('Voz: sem chave do Gemini responde 503, com timeout 504 e com áudio sem fala 422', async () => {
  const semChave = await startTestServer({
    vozProviders: { transcribe: fakeTranscribe({ erro: new ProviderError('missing_key') }) },
  });
  try {
    const user = await registerUser(semChave);
    const res = await pedir(semChave, user.accessToken);
    assert.equal(res.status, 503);
    assert.equal(res.body.error.code, 'transcribe_unavailable');
    assert.deepEqual(res.body.error.details.missing, ['GEMINI_API_KEY']);
  } finally {
    await semChave.stop();
  }

  const lento = await startTestServer({
    vozProviders: { transcribe: fakeTranscribe({ erro: new ProviderError('timeout') }) },
  });
  try {
    const user = await registerUser(lento);
    const res = await pedir(lento, user.accessToken);
    assert.equal(res.status, 504);
    assert.equal(res.body.error.code, 'provider_timeout');
  } finally {
    await lento.stop();
  }

  const mudo = await startTestServer({
    vozProviders: { transcribe: fakeTranscribe({ texto: '   ' }) },
  });
  try {
    const user = await registerUser(mudo);
    const res = await pedir(mudo, user.accessToken);
    assert.equal(res.status, 422);
    assert.equal(res.body.error.code, 'voice_empty');
  } finally {
    await mudo.stop();
  }
});

test('Voz: texto cortado ao limite do contrato', async () => {
  const transcribe = fakeTranscribe({ texto: 'a'.repeat(25000) });
  const srv = await startTestServer({ vozProviders: { transcribe } });
  try {
    const user = await registerUser(srv);
    const res = await pedir(srv, user.accessToken);
    assert.equal(res.status, 200);
    assert.equal(res.body.texto.length, 20000);
    assert.equal(res.body.cortado, true);
  } finally {
    await srv.stop();
  }
});

test('Voz: 30 transcrições por hora por utilizador', async () => {
  const transcribe = fakeTranscribe();
  const srv = await startTestServer({
    vozProviders: { transcribe },
    rateLimitDisabled: false,
  });
  try {
    const user = await registerUser(srv);
    for (let i = 0; i < 30; i += 1) {
      const res = await pedir(srv, user.accessToken);
      assert.equal(res.status, 200, `pedido ${i + 1}: ${JSON.stringify(res.body)}`);
    }
    const bloqueado = await pedir(srv, user.accessToken);
    assert.equal(bloqueado.status, 429);
    assert.equal(bloqueado.body.error.code, 'rate_limited');
    assert.ok(Number(bloqueado.headers.get('retry-after')) > 0);
  } finally {
    await srv.stop();
  }
});
