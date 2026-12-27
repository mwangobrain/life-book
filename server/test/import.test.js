// Importar memórias (§24): ler o ficheiro, transcrever e dividir em rascunhos.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, registerUser } from './helpers.js';
import { limparMemoria, semRepeticoes } from '../src/import/index.js';

const fakeEstruturar = (over = {}) => {
  const chamadas = [];
  const fn = async (pedido) => {
    chamadas.push(pedido);
    if (over.erro) throw over.erro;
    return (
      over.resposta || {
        memorias: [
          {
            titulo: 'A casa de adobe',
            etapa: 'infantil',
            narrativa: 'Era uma casa de adobe com um poço ao fundo e a mãe à porta.',
            ano: '1958',
            mes: '6',
            dia: '',
            pessoas: ['Mãe'],
            lugar: 'Chaves',
            bens: ['poço'],
            emocoes: ['saudade', 'inventada'],
            nota: 'O mês é uma suposição.',
          },
          {
            titulo: '',
            etapa: 'inventada',
            narrativa: 'x',
          },
          {
            titulo: 'O primeiro emprego',
            etapa: 'juventude',
            narrativa: 'Fui trabalhar para o armazém do senhor Alfredo aos quinze anos.',
            emocoes: ['orgulho'],
          },
        ],
      }
    );
  };
  fn.chamadas = chamadas;
  return fn;
};

const texto = 'A casa de adobe. '.repeat(20);

const pedir = (srv, token, body) => srv.request('POST', '/import/structure', { token, body });

test('Importar: sem sessão não há importação', async () => {
  const srv = await startTestServer({ importProviders: { estruturar: fakeEstruturar() } });
  try {
    assert.equal((await pedir(srv, null, { texto })).status, 401);
    assert.equal(
      (await srv.request('POST', '/import/extract', { body: { base64: 'AAA' } })).status,
      401,
    );
  } finally {
    await srv.stop();
  }
});

test('Importar: divide o texto em memórias limpas, sem inventar etapas nem emoções', async () => {
  const estruturar = fakeEstruturar();
  const srv = await startTestServer({ importProviders: { estruturar } });
  try {
    const user = await registerUser(srv);
    const res = await pedir(srv, user.accessToken, { texto, origem: 'caderno.docx' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.memorias.length, 2);
    const [primeira, segunda] = res.body.memorias;
    assert.equal(primeira.titulo, 'A casa de adobe');
    assert.equal(primeira.ano, '1958');
    assert.equal(primeira.mes, '06');
    assert.equal(primeira.dia, '');
    assert.deepEqual(primeira.emocoes, ['saudade']); // «inventada» fica de fora
    assert.equal(primeira.nota, 'O mês é uma suposição.');
    assert.equal(segunda.etapa, 'juventude');
    assert.equal(estruturar.chamadas.length, 1);
    assert.match(estruturar.chamadas[0].prompt, /caderno\.docx/);
  } finally {
    await srv.stop();
  }
});

test('Importar: texto curto é recusado com uma frase clara', async () => {
  const srv = await startTestServer({ importProviders: { estruturar: fakeEstruturar() } });
  try {
    const user = await registerUser(srv);
    const res = await pedir(srv, user.accessToken, { texto: 'Foi bom.' });
    assert.equal(res.status, 422);
    assert.match(res.body.error.details.fields.texto, /200/);
  } finally {
    await srv.stop();
  }
});

test('Importar: resposta sem memórias utilizáveis não passa', async () => {
  const srv = await startTestServer({
    importProviders: { estruturar: fakeEstruturar({ resposta: { memorias: [{ titulo: 'x' }] } }) },
  });
  try {
    const user = await registerUser(srv);
    const res = await pedir(srv, user.accessToken, { texto });
    assert.equal(res.status, 502);
    assert.match(res.body.error.message, /Não encontrei memórias/);
  } finally {
    await srv.stop();
  }
});

test('Importar: documento PDF é lido no servidor e volta como texto', async () => {
  const srv = await startTestServer({
    importProviders: { lerDocumento: async () => 'A minha vida começou em Chaves.\n\nDepois fui para Luanda.' },
  });
  try {
    const user = await registerUser(srv);
    const res = await srv.request('POST', '/import/extract', {
      token: user.accessToken,
      body: {
        base64: Buffer.from('conteúdo falso do pdf').toString('base64'),
        mimeType: 'application/pdf',
        nome: 'memorias.pdf',
      },
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.match(res.body.texto, /Chaves/);
    assert.ok(res.body.caracteres > 10);
  } finally {
    await srv.stop();
  }
});

test('Importar: ficheiro grande ou sem texto é recusado', async () => {
  const srv = await startTestServer({
    importProviders: { lerDocumento: async () => '   ' },
  });
  try {
    const user = await registerUser(srv);
    const vazio = await srv.request('POST', '/import/extract', {
      token: user.accessToken,
      body: { base64: Buffer.from('x').toString('base64'), mimeType: 'application/pdf' },
    });
    assert.equal(vazio.status, 422);
    const grande = await srv.request('POST', '/import/extract', {
      token: user.accessToken,
      body: { base64: Buffer.alloc(13 * 1024 * 1024).toString('base64'), mimeType: 'application/pdf' },
    });
    assert.equal(grande.status, 413);
  } finally {
    await srv.stop();
  }
});

test('Importar: áudio e vídeo são transcritos; formato estranho não', async () => {
  const srv = await startTestServer({
    importProviders: { transcrever: async () => 'A minha mãe chamava-se Amélia e cantava enquanto cozinhava.' },
  });
  try {
    const user = await registerUser(srv);
    const base64 = Buffer.from('som').toString('base64');
    const audio = await srv.request('POST', '/import/transcribe', {
      token: user.accessToken,
      body: { base64, mimeType: 'audio/mpeg', duracaoSegundos: 90 },
    });
    assert.equal(audio.status, 200, JSON.stringify(audio.body));
    assert.match(audio.body.texto, /Amélia/);
    const video = await srv.request('POST', '/import/transcribe', {
      token: user.accessToken,
      body: { base64, mimeType: 'video/mp4' },
    });
    assert.equal(video.status, 200);
    const estranho = await srv.request('POST', '/import/transcribe', {
      token: user.accessToken,
      body: { base64, mimeType: 'application/zip' },
    });
    assert.equal(estranho.status, 422);
  } finally {
    await srv.stop();
  }
});

test('limparMemoria e semRepeticoes: limites e repetições', () => {
  const memoria = limparMemoria(
    {
      titulo: 'a'.repeat(300),
      etapa: 'infantil',
      narrativa: 'Narrativa suficientemente longa para passar o mínimo exigido.',
      ano: '182',
      mes: '13',
      emocoes: ['medo', 'medo'],
    },
    0,
  );
  assert.equal(memoria.titulo.length, 120);
  assert.equal(memoria.ano, ''); // 182 não é um ano a sério
  assert.equal(memoria.mes, '');
  assert.deepEqual(memoria.emocoes, ['medo', 'medo']);
  assert.equal(limparMemoria({ narrativa: 'curta' }, 1), null);
  // Uma etapa desconhecida cai no adulto, em vez de partir a importação.
  const semEtapa = limparMemoria(
    { titulo: 'Sem etapa', etapa: 'inventada', narrativa: 'Texto suficientemente longo para isto passar.' },
    2,
  );
  assert.equal(semEtapa.etapa, 'adulto');

  const a = { titulo: 'Igual', narrativa: 'A mesma coisa contada outra vez com palavras iguais.' };
  const b = { ...a };
  assert.equal(semRepeticoes([a, b]).length, 1);
});
