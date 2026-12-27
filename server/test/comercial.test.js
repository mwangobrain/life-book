// Camada comercial (§15): pedidos, referência, comprovativos, aprovação, quotas, admin e auditoria.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { startTestServer, loginUser, registerUser } from './helpers.js';

const ADMIN = { adminEmail: 'admin@exemplo.ao', adminPassword: 'segredo-admin-123' };
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('comprovativo-de-teste'),
]);

function pedido(over = {}) {
  return {
    nome: 'Ana Silva',
    email: 'ana@exemplo.ao',
    telefone: '+244923000111',
    pais: 'Angola',
    cidade: 'Luanda',
    packageId: 'pkg_familia',
    livroNome: 'A minha vida',
    ...over,
  };
}

async function withServer(options, fn) {
  const srv = await startTestServer(options);
  try {
    await fn(srv);
  } finally {
    await srv.stop();
  }
}

async function criarPedido(srv, over = {}) {
  const r = await srv.request('POST', '/license-requests', { body: pedido(over) });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}

function snapshotBody(size, baseVersion = 0) {
  return {
    baseVersion,
    alg: 'AES-256-GCM',
    kdf: {
      algorithm: 'PBKDF2-HMAC-SHA256',
      iterations: 100000,
      salt: Buffer.alloc(16, 2).toString('base64'),
    },
    iv: Buffer.alloc(12, 3).toString('base64'),
    ciphertext: Buffer.alloc(size, 7).toString('base64'),
    deviceId: 'dev_teste',
  };
}

test('pacotes públicos: só os ativos, com preço e quota', async () => {
  await withServer(ADMIN, async (srv) => {
    const admin = await loginUser(srv, ADMIN.adminEmail, ADMIN.adminPassword);
    const inicio = await srv.request('GET', '/public/packages');
    assert.equal(inicio.status, 200);
    assert.equal(inicio.body.packages.length, 3);
    assert.equal(inicio.body.packages[0].quotaBytes, 1024 ** 3);
    // Preços de 2026-12: anual na tabela, mensal = anual/12 + 10%.
    assert.equal(inicio.body.packages[0].nome, 'Essencial');
    assert.equal(inicio.body.packages[0].precoAnualCentavos, 30000000);
    assert.equal(inicio.body.packages[0].precoMensalCentavos, 2750000);
    assert.equal(inicio.body.packages[2].precoAnualCentavos, 120000000);
    assert.equal(inicio.body.packages[2].precoMensalCentavos, 11000000);
    assert.equal(inicio.body.packages[0].limites.pesquisasVida, 0);
    assert.equal(inicio.body.packages[0].inclui.vidaDigital, false);

    const criado = await srv.request('POST', '/admin/packages', {
      token: admin.accessToken,
      body: { nome: 'Teste', gb: 2, precoCentavos: 2500, moeda: 'EUR', ativo: false },
    });
    assert.equal(criado.status, 201);
    assert.equal(criado.body.package.preco, 25);

    const depois = await srv.request('GET', '/public/packages');
    assert.equal(depois.body.packages.length, 3, 'pacote inativo não aparece no site');

    const lista = await srv.request('GET', '/admin/packages', { token: admin.accessToken });
    assert.equal(lista.body.packages.length, 4);

    const ativado = await srv.request('PATCH', `/admin/packages/${criado.body.package.id}`, {
      token: admin.accessToken,
      body: { ativo: true },
    });
    assert.equal(ativado.body.package.ativo, true);
  });
});

test('pedido de licença: referência única, dados de pagamento e token', async () => {
  await withServer({ ...ADMIN, paymentIban: 'AO06 0000 0000 0000 0000 0', paymentHolder: 'O Livro Vivo' }, async (srv) => {
    const primeiro = await criarPedido(srv);
    assert.match(primeiro.pedido.referencia, /^LV-\d{4}-\d{5}$/);
    assert.equal(primeiro.pedido.estado, 'pedido');
    assert.equal(primeiro.pedido.pacote.gb, 5);
    assert.equal(primeiro.pagamento.iban, 'AO06 0000 0000 0000 0000 0');
    assert.equal(primeiro.pagamento.titular, 'O Livro Vivo');
    assert.ok(primeiro.token.length >= 32);

    const segundo = await criarPedido(srv, { email: 'bruno@exemplo.ao', nome: 'Bruno' });
    assert.notEqual(primeiro.pedido.referencia, segundo.pedido.referencia);

    // O mesmo pedido, lido com o token certo.
    const lido = await srv.request('GET', `/license-requests/${primeiro.pedido.id}?token=${primeiro.token}`);
    assert.equal(lido.status, 200);
    assert.equal(lido.body.pedido.referencia, primeiro.pedido.referencia);

    // Sem token, ou com token de outro pedido: não existe.
    const semToken = await srv.request('GET', `/license-requests/${primeiro.pedido.id}`);
    assert.equal(semToken.status, 404);
    const outroToken = await srv.request(
      'GET',
      `/license-requests/${primeiro.pedido.id}?token=${segundo.token}`,
    );
    assert.equal(outroToken.status, 404, 'um token não abre outro pedido');

    const recibo = await srv.request('GET', `/license-requests/${primeiro.pedido.id}/recibo?token=${primeiro.token}`, {
      raw: true,
    });
    assert.equal(recibo.status, 200);
    assert.match(recibo.headers.get('content-type'), /text\/html/);
    const html = await recibo.text();
    assert.ok(html.includes(primeiro.pedido.referencia));
    assert.ok(html.includes('Pedido de licença'));
  });
});

test('pedido inválido devolve 422 com os campos em falta', async () => {
  await withServer(ADMIN, async (srv) => {
    const r = await srv.request('POST', '/license-requests', {
      body: { nome: 'A', email: 'não-é-email', packageId: 'pkg_inexistente' },
    });
    assert.equal(r.status, 422);
    assert.equal(r.body.error.code, 'validation_error');
    Object.keys(r.body.error.details.fields).forEach((campo) => {
      assert.ok(['nome', 'email', 'telefone', 'pais', 'cidade', 'livroNome'].includes(campo));
    });

    const pacoteErrado = await srv.request('POST', '/license-requests', {
      body: pedido({ packageId: 'pkg_inexistente' }),
    });
    assert.equal(pacoteErrado.status, 422);
  });
});

test('comprovativo: upload autenticado, nome opaco e leitura só pelo admin', async () => {
  await withServer(ADMIN, async (srv) => {
    const criado = await criarPedido(srv);
    const admin = await loginUser(srv, ADMIN.adminEmail, ADMIN.adminPassword);

    const envio = await srv.request('POST', `/license-requests/${criado.pedido.id}/comprovativo`, {
      body: { token: criado.token, mimeType: 'image/png', data: PNG.toString('base64') },
    });
    assert.equal(envio.status, 200, JSON.stringify(envio.body));
    assert.equal(envio.body.pedido.estado, 'comprovativo_recebido');
    assert.equal(envio.body.comprovativo.mimeType, 'image/png');

    // Ficheiro fora do git, com nome opaco.
    const ficheiros = fs.readdirSync(srv.config.comprovativosDir);
    assert.equal(ficheiros.length, 1);
    assert.match(ficheiros[0], /^req_.*\.bin$/);
    assert.ok(!ficheiros[0].includes('ana'));

    const prova = await srv.request('GET', `/admin/license-requests/${criado.pedido.id}/comprovativo`, {
      token: admin.accessToken,
      raw: true,
    });
    assert.equal(prova.status, 200);
    assert.equal(prova.headers.get('content-type'), 'image/png');
    const bytes = Buffer.from(await prova.arrayBuffer());
    assert.ok(bytes.equals(PNG));

    // Sem admin, o comprovativo não é público.
    const utilizador = await registerUser(srv, 'curioso@exemplo.ao');
    const proibido = await srv.request('GET', `/admin/license-requests/${criado.pedido.id}/comprovativo`, {
      token: utilizador.accessToken,
    });
    assert.equal(proibido.status, 403);
  });
});

test('comprovativo: token errado, tipo errado e tamanho acima de 5 MB', async () => {
  await withServer(ADMIN, async (srv) => {
    const criado = await criarPedido(srv);

    const semToken = await srv.request('POST', `/license-requests/${criado.pedido.id}/comprovativo`, {
      body: { token: 'x'.repeat(48), mimeType: 'image/png', data: PNG.toString('base64') },
    });
    assert.equal(semToken.status, 404);

    const texto = await srv.request('POST', `/license-requests/${criado.pedido.id}/comprovativo`, {
      body: { token: criado.token, mimeType: 'image/png', data: Buffer.from('não sou um png').toString('base64') },
    });
    assert.equal(texto.status, 415, 'o tipo é confirmado pelos bytes, não pelo que o cliente diz');

    const grande = Buffer.alloc(5 * 1024 * 1024 + 10, 1);
    grande.write('%PDF-', 0, 'latin1');
    const excessivo = await srv.request('POST', `/license-requests/${criado.pedido.id}/comprovativo`, {
      body: { token: criado.token, mimeType: 'application/pdf', data: grande.toString('base64') },
    });
    assert.equal(excessivo.status, 413);
    assert.equal(excessivo.body.error.code, 'payload_too_large');
  });
});

test('aprovação: cria conta com quota, código único ligado ao utilizador e entrega por email', async () => {
  const enviados = [];
  const mailer = {
    configured: true,
    async send(msg) {
      enviados.push(msg);
      return { sent: true };
    },
  };
  await withServer({ ...ADMIN, mailer }, async (srv) => {
    const criado = await criarPedido(srv);
    const admin = await loginUser(srv, ADMIN.adminEmail, ADMIN.adminPassword);

    const aprovado = await srv.request('POST', `/admin/license-requests/${criado.pedido.id}/approve`, {
      token: admin.accessToken,
    });
    assert.equal(aprovado.status, 200, JSON.stringify(aprovado.body));
    assert.equal(aprovado.body.pedido.estado, 'entregue');
    assert.equal(aprovado.body.entrega.email, 'enviado');
    assert.equal(aprovado.body.conta.quotaBytes, 5 * 1024 ** 3);
    assert.equal(aprovado.body.licenca.codigo, null, 'o código segue por email, não pelo JSON');

    assert.equal(enviados.length, 1);
    assert.equal(enviados[0].to, 'ana@exemplo.ao');
    const email = enviados[0].text;
    assert.ok(email.includes(criado.pedido.referencia));
    const palavra = /Palavra-passe temporária: (\S+)/.exec(email)[1];

    // A conta entra com a palavra-passe temporária e já tem a quota do pacote.
    const sessao = await loginUser(srv, 'ana@exemplo.ao', palavra);
    assert.equal(sessao.user.mustChangePassword, true);
    const me = await srv.request('GET', '/auth/me', { token: sessao.accessToken });
    assert.equal(me.body.quota.bytes, 5 * 1024 ** 3);
    assert.equal(me.body.quota.used, 0);
    assert.equal(me.body.license.packageGb, 5);

    // O código de licença é único e verifica no servidor.
    const codigo = /(LV2\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)/.exec(email)[1];
    const verificado = await srv.request('POST', '/license/verify', {
      body: { licenseCode: codigo, deviceId: 'dev_ana' },
    });
    assert.equal(verificado.status, 200);
    assert.equal(verificado.body.license.packageGb, 5);
    // Família: três dispositivos e licença anual (um ano a contar da aprovação).
    assert.equal(verificado.body.license.maxDevices, 3);
    assert.equal(verificado.body.license.plan, 'annual');
    assert.ok(verificado.body.license.expiresAt);

    // Um segundo pedido dá outra conta e outro código.
    const outro = await criarPedido(srv, { email: 'bruno@exemplo.ao', nome: 'Bruno Costa' });
    const aprovado2 = await srv.request('POST', `/admin/license-requests/${outro.pedido.id}/approve`, {
      token: admin.accessToken,
    });
    assert.equal(aprovado2.status, 200);
    assert.notEqual(aprovado2.body.conta.id, aprovado.body.conta.id);
    assert.notEqual(aprovado2.body.licenca.id, aprovado.body.licenca.id);

    // Aprovar outra vez já não é possível.
    const repetido = await srv.request('POST', `/admin/license-requests/${criado.pedido.id}/approve`, {
      token: admin.accessToken,
    });
    assert.equal(repetido.status, 422);
  });
});

test('sem SMTP: a entrega fica por enviar e o admin vê a mensagem pronta', async () => {
  await withServer(ADMIN, async (srv) => {
    const criado = await criarPedido(srv);
    const admin = await loginUser(srv, ADMIN.adminEmail, ADMIN.adminPassword);
    const aprovado = await srv.request('POST', `/admin/license-requests/${criado.pedido.id}/approve`, {
      token: admin.accessToken,
    });
    assert.equal(aprovado.status, 200);
    assert.equal(aprovado.body.pedido.estado, 'aprovado');
    assert.equal(aprovado.body.entrega.email, 'por_enviar');
    assert.ok(aprovado.body.entrega.mensagem.includes('Palavra-passe temporária'));
    assert.match(aprovado.body.licenca.codigo, /^LV2\./);

    // A mensagem fica guardada para o admin copiar mais tarde.
    const detalhe = await srv.request('GET', `/admin/license-requests/${criado.pedido.id}`, {
      token: admin.accessToken,
    });
    assert.equal(detalhe.body.pedido.entrega.estado, 'por_enviar');
    assert.ok(detalhe.body.pedido.entrega.mensagem.includes('Palavra-passe temporária'));

    // Sem SMTP configurado, reenviar explica o que falta.
    const reenvio = await srv.request('POST', `/admin/license-requests/${criado.pedido.id}/resend`, {
      token: admin.accessToken,
    });
    assert.equal(reenvio.status, 422);
    assert.equal(reenvio.body.error.details.fields.smtp !== undefined, true);
  });
});

test('recusa: nota obrigatória e pedido recusado não se aprova', async () => {
  await withServer(ADMIN, async (srv) => {
    const criado = await criarPedido(srv);
    const admin = await loginUser(srv, ADMIN.adminEmail, ADMIN.adminPassword);

    const semNota = await srv.request('POST', `/admin/license-requests/${criado.pedido.id}/reject`, {
      token: admin.accessToken,
      body: {},
    });
    assert.equal(semNota.status, 422);

    const recusado = await srv.request('POST', `/admin/license-requests/${criado.pedido.id}/reject`, {
      token: admin.accessToken,
      body: { nota: 'Comprovativo ilegível.' },
    });
    assert.equal(recusado.status, 200);
    assert.equal(recusado.body.pedido.estado, 'recusado');
    assert.equal(recusado.body.pedido.notaRecusa, 'Comprovativo ilegível.');

    const aprovar = await srv.request('POST', `/admin/license-requests/${criado.pedido.id}/approve`, {
      token: admin.accessToken,
    });
    assert.equal(aprovar.status, 422);

    const comprovativo = await srv.request('POST', `/license-requests/${criado.pedido.id}/comprovativo`, {
      body: { token: criado.token, mimeType: 'image/png', data: PNG.toString('base64') },
    });
    assert.equal(comprovativo.status, 422, 'pedido recusado não aceita comprovativo');
  });
});

test('quotas: sync acima do pacote devolve 413 com mensagem clara', async () => {
  await withServer(ADMIN, async (srv) => {
    const criado = await criarPedido(srv);
    const admin = await loginUser(srv, ADMIN.adminEmail, ADMIN.adminPassword);
    const aprovado = await srv.request('POST', `/admin/license-requests/${criado.pedido.id}/approve`, {
      token: admin.accessToken,
    });
    const contaId = aprovado.body.conta.id;
    const palavra = /Palavra-passe temporária: (\S+)/.exec(aprovado.body.entrega.mensagem)[1];

    const lista = await srv.request('GET', '/admin/accounts', { token: admin.accessToken });
    assert.equal(lista.body.accounts.length, 1);
    assert.equal(lista.body.accounts[0].consumoBytes, 0);
    assert.equal(lista.body.accounts[0].quotaBytes, 5 * 1024 ** 3);

    // Quota pequena para não escrever 1 GB no teste.
    const quota = await srv.request('PATCH', `/admin/accounts/${contaId}`, {
      token: admin.accessToken,
      body: { quotaBytes: 1000 },
    });
    assert.equal(quota.status, 200);
    assert.equal(quota.body.conta.quotaBytes, 1000);

    const sessao = await loginUser(srv, 'ana@exemplo.ao', palavra);
    const cabe = await srv.request('PUT', '/sync/snapshot', { token: sessao.accessToken, body: snapshotBody(200) });
    assert.equal(cabe.status, 200);

    const excede = await srv.request('PUT', '/sync/snapshot', {
      token: sessao.accessToken,
      body: snapshotBody(2000, 1),
    });
    assert.equal(excede.status, 413);
    assert.equal(excede.body.error.code, 'quota_exceeded');
    assert.equal(excede.body.error.details.quotaBytes, 1000);
    assert.match(excede.body.error.message, /pacote/i);

    // O consumo aparece ao admin (só o tamanho do snapshot, nunca o conteúdo).
    const depois = await srv.request('GET', '/admin/accounts', { token: admin.accessToken });
    assert.equal(depois.body.accounts[0].consumoBytes, 200);
  });
});

test('admin: só o papel admin entra, e tudo fica na auditoria', async () => {
  await withServer(ADMIN, async (srv) => {
    const utilizador = await registerUser(srv, 'comum@exemplo.ao');
    const proibido = await srv.request('GET', '/admin/license-requests', { token: utilizador.accessToken });
    assert.equal(proibido.status, 403);
    assert.equal(proibido.body.error.code, 'forbidden');
    const semSessao = await srv.request('GET', '/admin/license-requests');
    assert.equal(semSessao.status, 401);

    const criado = await criarPedido(srv);
    const admin = await loginUser(srv, ADMIN.adminEmail, ADMIN.adminPassword);
    await srv.request('POST', `/admin/license-requests/${criado.pedido.id}/pay`, { token: admin.accessToken });
    await srv.request('POST', `/admin/license-requests/${criado.pedido.id}/approve`, { token: admin.accessToken });

    const auditoria = await srv.request('GET', '/admin/audit', { token: admin.accessToken });
    assert.equal(auditoria.status, 200);
    const acoes = auditoria.body.entries.map((e) => e.acao);
    assert.ok(acoes.includes('pedido.pago'));
    assert.ok(acoes.includes('pedido.aprovado'));
    assert.ok(auditoria.body.entries.every((e) => !JSON.stringify(e.detalhe).includes('@exemplo.ao')));
  });
});

test('definições: prefixo da referência e dados de pagamento mudam no painel', async () => {
  await withServer(ADMIN, async (srv) => {
    const admin = await loginUser(srv, ADMIN.adminEmail, ADMIN.adminPassword);
    const atuais = await srv.request('GET', '/admin/settings', { token: admin.accessToken });
    assert.equal(atuais.body.referencia.prefixo, 'LV');

    const novos = await srv.request('PATCH', '/admin/settings', {
      token: admin.accessToken,
      body: {
        referencia: { prefixo: 'liv' },
        pagamento: { iban: 'PT50 0002 0123 1234 5678 9015 4', entidade: '12345', titular: 'Livro Vivo Lda.' },
      },
    });
    assert.equal(novos.status, 200);
    assert.equal(novos.body.referencia.prefixo, 'LIV');

    const criado = await criarPedido(srv);
    assert.match(criado.pedido.referencia, /^LIV-\d{4}-\d{5}$/);
    assert.equal(criado.pagamento.iban, 'PT50 0002 0123 1234 5678 9015 4');
    assert.equal(criado.pagamento.entidade, '12345');
  });
});

test('restauro de credenciais: nova palavra-passe temporária, sessões antigas caem', async () => {
  const enviados = [];
  const mailer = {
    configured: true,
    async send(msg) {
      enviados.push(msg);
      return { sent: true };
    },
  };
  await withServer({ ...ADMIN, mailer }, async (srv) => {
    const criado = await criarPedido(srv);
    const admin = await loginUser(srv, ADMIN.adminEmail, ADMIN.adminPassword);
    const aprovado = await srv.request('POST', `/admin/license-requests/${criado.pedido.id}/approve`, {
      token: admin.accessToken,
    });
    const primeira = /Palavra-passe temporária: (\S+)/.exec(enviados[0].text)[1];
    const sessao = await loginUser(srv, 'ana@exemplo.ao', primeira);

    const reposicao = await srv.request('POST', `/admin/accounts/${aprovado.body.conta.id}/reset-password`, {
      token: admin.accessToken,
    });
    assert.equal(reposicao.status, 200);
    assert.equal(reposicao.body.entrega.email, 'enviado');
    const segunda = /Palavra-passe temporária: (\S+)/.exec(enviados[1].text)[1];
    assert.notEqual(segunda, primeira);

    // A palavra-passe antiga já não vale e a sessão anterior foi revogada.
    const antiga = await srv.request('POST', '/auth/login', {
      body: { email: 'ana@exemplo.ao', password: primeira },
    });
    assert.equal(antiga.status, 401);
    const renovacao = await srv.request('POST', '/auth/refresh', { body: { refreshToken: sessao.refreshToken } });
    assert.equal(renovacao.status, 401);

    const nova = await loginUser(srv, 'ana@exemplo.ao', segunda);
    assert.equal(nova.user.mustChangePassword, true);
  });
});

test('a conta entregue troca a palavra-passe temporária por uma própria', async () => {
  await withServer(ADMIN, async (srv) => {
    const criado = await criarPedido(srv);
    const admin = await loginUser(srv, ADMIN.adminEmail, ADMIN.adminPassword);
    const aprovado = await srv.request('POST', `/admin/license-requests/${criado.pedido.id}/approve`, {
      token: admin.accessToken,
    });
    const temporaria = /Palavra-passe temporária: (\S+)/.exec(aprovado.body.entrega.mensagem)[1];
    const sessao = await loginUser(srv, 'ana@exemplo.ao', temporaria);

    const curta = await srv.request('POST', '/auth/password', {
      token: sessao.accessToken,
      body: { currentPassword: temporaria, newPassword: 'curta' },
    });
    assert.equal(curta.status, 422);

    const errada = await srv.request('POST', '/auth/password', {
      token: sessao.accessToken,
      body: { currentPassword: 'outra-coisa', newPassword: 'a-minha-palavra-2026' },
    });
    assert.equal(errada.status, 401);

    const mudada = await srv.request('POST', '/auth/password', {
      token: sessao.accessToken,
      body: { currentPassword: temporaria, newPassword: 'a-minha-palavra-2026' },
    });
    assert.equal(mudada.status, 200);
    assert.equal(mudada.body.ok, true);

    const antiga = await srv.request('POST', '/auth/login', {
      body: { email: 'ana@exemplo.ao', password: temporaria },
    });
    assert.equal(antiga.status, 401);
    const nova = await loginUser(srv, 'ana@exemplo.ao', 'a-minha-palavra-2026');
    assert.equal(nova.user.mustChangePassword, false);
  });
});

test('lista de pedidos: filtro por estado e busca por referência', async () => {
  await withServer(ADMIN, async (srv) => {
    const a = await criarPedido(srv);
    await criarPedido(srv, { email: 'bruno@exemplo.ao', nome: 'Bruno' });
    const admin = await loginUser(srv, ADMIN.adminEmail, ADMIN.adminPassword);
    await srv.request('POST', `/admin/license-requests/${a.pedido.id}/reject`, {
      token: admin.accessToken,
      body: { nota: 'Duplicado.' },
    });

    const recusados = await srv.request('GET', '/admin/license-requests?estado=recusado', {
      token: admin.accessToken,
    });
    assert.equal(recusados.body.total, 1);
    assert.equal(recusados.body.requests[0].id, a.pedido.id);

    const busca = await srv.request('GET', `/admin/license-requests?q=${a.pedido.referencia}`, {
      token: admin.accessToken,
    });
    assert.equal(busca.body.total, 1);

    const invalido = await srv.request('GET', '/admin/license-requests?estado=inventado', {
      token: admin.accessToken,
    });
    assert.equal(invalido.status, 422);
  });
});

test('comprovativos ficam fora do git', () => {
  const root = path.resolve(import.meta.dirname, '../..');
  const ignorado = fs.readFileSync(path.join(root, '.gitignore'), 'utf8');
  assert.match(ignorado, /server\/data\//);
  assert.match(ignorado, /\.pem/);
});
