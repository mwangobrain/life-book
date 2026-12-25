// Rotas públicas da camada comercial (§15): pacotes, pedido de licença, comprovativo e recibo.
import { errors } from '../errors.js';
import { isEmail, isNonEmptyString, normalizeEmail } from '../http.js';
import { paymentDetails } from '../settings.js';
import {
  createRequest,
  findRequestByToken,
  listPackages,
  publicRequestForClient,
  storeProof,
} from '../comercial/pedidos.js';

const ESTADO_LABEL = {
  pedido: 'Pedido recebido',
  comprovativo_recebido: 'Comprovativo recebido',
  pago: 'Pagamento confirmado',
  aprovado: 'Aprovado — credenciais preparadas',
  entregue: 'Concluído — credenciais enviadas',
  recusado: 'Recusado',
};

export async function getPackages(ctx) {
  return { status: 200, body: { packages: listPackages(ctx.db, { onlyActive: true }) } };
}

function validateRequest(body) {
  const fields = {};
  const nome = String(body.nome || '').trim();
  const email = normalizeEmail(body.email);
  const telefone = String(body.telefone || '').trim();
  const pais = String(body.pais || '').trim();
  const cidade = String(body.cidade || '').trim();
  const livro = String(body.livroNome || body.livro || '').trim();

  if (!isNonEmptyString(nome, 2, 120)) fields.nome = 'Escreve o teu nome completo (2 a 120 caracteres).';
  if (!isEmail(email)) fields.email = 'Email inválido.';
  if (!isNonEmptyString(telefone, 6, 32)) fields.telefone = 'Indica um telefone com indicativo (6 a 32 caracteres).';
  if (!isNonEmptyString(pais, 2, 80)) fields.pais = 'Indica o país.';
  if (!isNonEmptyString(cidade, 2, 80)) fields.cidade = 'Indica a cidade.';
  if (!isNonEmptyString(body.packageId, 3, 60)) fields.packageId = 'Escolhe um pacote.';
  if (!isNonEmptyString(livro, 1, 120)) fields.livroNome = 'Indica o nome do livro.';
  return { fields, values: { nome, email, telefone, pais, cidade, livroNome: livro, packageId: body.packageId } };
}

export async function createLicenseRequest(ctx) {
  const { fields, values } = validateRequest(ctx.body);
  if (Object.keys(fields).length) throw errors.validationError('Confirma os dados do pedido.', fields);

  ctx.applyRate('licenseRequestCreate');
  const created = createRequest(ctx.db, values);
  if (!created) {
    throw errors.validationError('Pacote indisponível.', { packageId: 'Escolhe um dos pacotes ativos.' });
  }
  const row = ctx.db.prepare('SELECT * FROM license_requests WHERE id = ?').get(created.id);

  return {
    status: 201,
    body: {
      pedido: { id: created.id, ...publicRequestForClient(row) },
      pagamento: paymentDetails(ctx.db),
      // O token só é devolvido aqui: é a chave do pedido para o comprovativo e o recibo.
      token: created.token,
    },
    headers: { 'Cache-Control': 'no-store' },
  };
}

/** Estado do pedido para quem tem o token (recarregar a página do pedido). */
export async function getLicenseRequest(ctx) {
  const token = ctx.query.get('token') || ctx.req.headers['x-request-token'] || '';
  const row = findRequestByToken(ctx.db, ctx.params.id, token);
  if (!row) throw errors.notFound('Pedido não encontrado.');
  return {
    status: 200,
    body: { pedido: publicRequestForClient(row), pagamento: paymentDetails(ctx.db) },
    headers: { 'Cache-Control': 'no-store' },
  };
}

export async function uploadProof(ctx) {
  const token =
    ctx.body.token || ctx.req.headers['x-request-token'] || String(ctx.query.get('token') || '');
  ctx.applyRate('licenseRequestProof');
  const result = storeProof(ctx.db, ctx.config, {
    id: ctx.params.id,
    token,
    mimeType: String(ctx.body.mimeType || ''),
    data: ctx.body.data,
  });
  if (result.error === 'not_found') throw errors.notFound('Pedido não encontrado.');
  if (result.error === 'too_large') {
    throw errors.payloadTooLarge(
      `O comprovativo pode ter no máximo ${Math.round(ctx.config.comprovativoMaxBytes / (1024 * 1024))} MB.`,
    );
  }
  if (result.error === 'unsupported_media_type') {
    throw errors.unsupportedMediaType('Envia um PDF, PNG, JPEG ou WebP.');
  }
  if (result.error === 'recusado') {
    throw errors.validationError('Este pedido já não aceita comprovativos.', { estado: 'recusado' });
  }
  if (result.error === 'empty') throw errors.validationError('O ficheiro está vazio.', { data: 'Obrigatório.' });

  const row = ctx.db.prepare('SELECT * FROM license_requests WHERE id = ?').get(ctx.params.id);
  return {
    status: 200,
    body: {
      pedido: publicRequestForClient(row),
      comprovativo: { bytes: result.bytes, mimeType: result.mimeType, recebidoEm: result.recebidoEm },
    },
    headers: { 'Cache-Control': 'no-store' },
  };
}

// ---------- recibo imprimível ----------

const esc = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const eur = (centavos, moeda) =>
  centavos > 0
    ? new Intl.NumberFormat('pt-PT', { style: 'currency', currency: moeda || 'EUR' }).format(centavos / 100)
    : 'a combinar';

export function receiptHtml(row, pagamento, pkg) {
  const data = new Date(row.criado_em).toLocaleString('pt-PT', { timeZone: 'Europe/Lisbon' });
  const linha = (rotulo, valor) =>
    `<tr><th scope="row">${esc(rotulo)}</th><td>${esc(valor)}</td></tr>`;
  return `<!doctype html>
<html lang="pt-PT">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Pedido ${esc(row.referencia)} — O Livro Vivo</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: Georgia, 'Times New Roman', serif; background: #f7e7ce; color: #2b2118; }
  main { max-width: 640px; margin: 0 auto; padding: 40px 24px 64px; }
  .marca { font-family: system-ui, sans-serif; letter-spacing: .18em; text-transform: uppercase; font-size: .8rem; color: #8a6f2c; }
  h1 { font-size: 1.9rem; margin: 12px 0 4px; }
  p.ref { font-family: ui-monospace, monospace; font-size: 1.35rem; letter-spacing: .06em; margin: 0 0 24px; }
  section { background: #fffdf8; border: 1px solid #e5cfa8; border-radius: 8px; padding: 20px 24px; margin-bottom: 16px; }
  h2 { font-size: 1.05rem; margin: 0 0 12px; font-family: system-ui, sans-serif; letter-spacing: .04em; text-transform: uppercase; color: #5f4e3c; }
  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: left; padding: 6px 0; vertical-align: top; font-size: .98rem; }
  th { font-weight: normal; color: #5f4e3c; width: 42%; }
  .nota { font-size: .92rem; color: #5f4e3c; line-height: 1.55; }
  .acoes { margin: 24px 0; font-family: system-ui, sans-serif; }
  button { font: inherit; padding: 10px 18px; border: 0; border-radius: 6px; background: #1e3a2e; color: #fff; cursor: pointer; }
  @media print { .acoes { display: none; } body { background: #fff; } section { border-color: #ccc; } }
</style>
</head>
<body>
<main>
  <p class="marca">O Livro Vivo</p>
  <h1>Pedido de licença</h1>
  <p class="ref">${esc(row.referencia)}</p>
  <div class="acoes"><button type="button" onclick="window.print()">Imprimir ou guardar em PDF</button></div>

  <section>
    <h2>Pedido</h2>
    <table>
      ${linha('Estado', ESTADO_LABEL[row.estado] || row.estado)}
      ${linha('Data', data)}
      ${linha('Nome', row.nome)}
      ${linha('Email', row.email)}
      ${linha('Telefone', row.telefone)}
      ${linha('Localidade', `${row.cidade}, ${row.pais}`)}
      ${linha('Livro', row.livro_nome)}
      ${linha('Pacote', `${row.package_nome} — ${row.package_gb} GB`)}
      ${linha('Valor', pkg ? eur(pkg.preco_centavos, pkg.moeda) : 'a combinar')}
    </table>
  </section>

  <section>
    <h2>Pagamento</h2>
    <table>
      ${linha('IBAN', pagamento.iban || '—')}
      ${linha('Entidade', pagamento.entidade || '—')}
      ${linha('Titular', pagamento.titular || '—')}
      ${linha('Referência', row.referencia)}
    </table>
    <p class="nota">${esc(
      pagamento.nota ||
        'Usa a referência na descrição da transferência. Depois envia o comprovativo na página do pedido.',
    )}</p>
  </section>

  <section>
    <h2>O que acontece a seguir</h2>
    <p class="nota">Depois de recebermos o comprovativo, confirmamos o pagamento e enviamos para ${esc(
      row.email,
    )} as credenciais da conta e o código de licença. A conta fica ligada a este pedido e não é transferível. O conteúdo do teu livro é cifrado no teu dispositivo: nem nós o conseguimos ler.</p>
  </section>
</main>
</body>
</html>`;
}

export async function getReceipt(ctx) {
  const token = ctx.query.get('token') || ctx.req.headers['x-request-token'] || '';
  const row = findRequestByToken(ctx.db, ctx.params.id, token);
  if (!row) throw errors.notFound('Pedido não encontrado.');
  const pkg = row.package_id
    ? ctx.db.prepare('SELECT * FROM packages WHERE id = ?').get(row.package_id)
    : null;
  return {
    status: 200,
    html: receiptHtml(row, paymentDetails(ctx.db), pkg),
    headers: {
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy':
        "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'",
    },
  };
}
