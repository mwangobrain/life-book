// Rotas do painel de administração da camada comercial (§15). Todas exigem role admin.
// O admin vê metadados (pedidos, pacotes, consumo); nunca o conteúdo do cliente.
import { errors } from '../errors.js';
import { isIntInRange, isNonEmptyString } from '../http.js';
import {
  approveRequest,
  audit,
  auditEntries,
  createPackage,
  deletePackage,
  listAccounts,
  listPackages,
  listRequests,
  markPaid,
  patchPackage,
  publicRequest,
  readProof,
  rejectRequest,
  resendCredentials,
  resetAccountPassword,
  REQUEST_STATES,
  setAccountQuota,
  settingsView,
  updateSettings,
} from '../comercial/pedidos.js';

const clamp = (value, min, max, fallback) => {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : fallback;
};

// ---------- pedidos ----------

export async function getRequests(ctx) {
  const estado = ctx.query.get('estado') || null;
  if (estado && !REQUEST_STATES.includes(estado)) {
    throw errors.validationError('Estado inválido.', { estado: REQUEST_STATES.join(' | ') });
  }
  return {
    status: 200,
    body: listRequests(ctx.db, {
      estado,
      q: (ctx.query.get('q') || '').trim(),
      limit: clamp(ctx.query.get('limit'), 1, 200, 50),
      offset: clamp(ctx.query.get('offset'), 0, 1e9, 0),
    }),
  };
}

export async function getRequest(ctx) {
  const row = ctx.db.prepare('SELECT * FROM license_requests WHERE id = ?').get(ctx.params.id);
  if (!row) throw errors.notFound('Pedido não encontrado.');
  return { status: 200, body: { pedido: publicRequest(row, { withDelivery: true }) } };
}

export async function getProof(ctx) {
  const proof = readProof(ctx.db, ctx.config, ctx.params.id);
  if (!proof) throw errors.notFound('Este pedido não tem comprovativo.');
  audit(ctx.db, {
    adminUserId: ctx.user.id,
    acao: 'pedido.comprovativo_aberto',
    alvoTipo: 'pedido',
    alvoId: ctx.params.id,
  });
  const extensao = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[
    proof.mimeType
  ] || 'bin';
  return {
    status: 200,
    file: {
      data: proof.data,
      contentType: proof.mimeType,
      filename: `comprovativo.${extensao}`,
    },
    headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' },
  };
}

export async function payRequest(ctx) {
  const result = markPaid(ctx.db, ctx.config, ctx.params.id, ctx.user.id);
  if (result.error === 'not_found') throw errors.notFound('Pedido não encontrado.');
  if (result.error) throw errors.validationError('Este pedido já não pode passar a pago.', { estado: result.error });
  return { status: 200, body: { pedido: publicRequest(ctx.db.prepare('SELECT * FROM license_requests WHERE id = ?').get(ctx.params.id), { withDelivery: true }) } };
}

export async function approve(ctx) {
  const result = await approveRequest({
    db: ctx.db,
    config: ctx.config,
    keys: ctx.keys,
    mailer: ctx.mailer,
    id: ctx.params.id,
    adminId: ctx.user.id,
  });
  if (result.error === 'not_found') throw errors.notFound('Pedido não encontrado.');
  if (result.error === 'email_taken') {
    throw errors.validationError('Já existe uma conta com este email.', {
      email: 'Usa o restauro de credenciais em Contas, ou recusa o pedido.',
    });
  }
  if (result.error) {
    throw errors.validationError('Este pedido já foi tratado.', { estado: result.error });
  }
  const row = ctx.db.prepare('SELECT * FROM license_requests WHERE id = ?').get(ctx.params.id);
  return {
    status: 200,
    body: {
      pedido: publicRequest(row, { withDelivery: true }),
      conta: result.conta,
      licenca: result.licenca,
      entrega: { email: result.entregue ? 'enviado' : 'por_enviar', mensagem: result.mensagem },
    },
  };
}

export async function reject(ctx) {
  const nota = String(ctx.body.nota || '').trim();
  if (!isNonEmptyString(nota, 3, 500)) {
    throw errors.validationError('Escreve o motivo da recusa.', { nota: '3 a 500 caracteres.' });
  }
  const result = rejectRequest(ctx.db, ctx.params.id, { nota, adminId: ctx.user.id });
  if (result.error === 'not_found') throw errors.notFound('Pedido não encontrado.');
  if (result.error) throw errors.validationError('Um pedido aprovado não se recusa.', { estado: result.error });
  return {
    status: 200,
    body: {
      pedido: publicRequest(ctx.db.prepare('SELECT * FROM license_requests WHERE id = ?').get(ctx.params.id), {
        withDelivery: true,
      }),
    },
  };
}

export async function resend(ctx) {
  const result = await resendCredentials({
    db: ctx.db,
    config: ctx.config,
    keys: ctx.keys,
    mailer: ctx.mailer,
    id: ctx.params.id,
    adminId: ctx.user.id,
  });
  if (result.error === 'not_found') throw errors.notFound('Pedido não encontrado.');
  if (result.error === 'estado') throw errors.validationError('Este pedido ainda não foi aprovado.');
  if (result.error === 'sem_mensagem') {
    throw errors.validationError('Já não há mensagem guardada. Repõe a palavra-passe em Contas.', {
      entrega: 'sem_mensagem',
    });
  }
  if (!result.entregue) {
    throw errors.validationError('O envio por email não está configurado neste servidor.', {
      smtp: 'Configura SMTP_HOST e SMTP_FROM, ou envia a mensagem à mão.',
    });
  }
  return {
    status: 200,
    body: {
      pedido: publicRequest(ctx.db.prepare('SELECT * FROM license_requests WHERE id = ?').get(ctx.params.id), {
        withDelivery: true,
      }),
    },
  };
}

// ---------- pacotes ----------

function packageFields(body, { partial = false } = {}) {
  const fields = {};
  const out = {};
  if (!partial || body.nome !== undefined) {
    if (!isNonEmptyString(body.nome, 2, 60)) fields.nome = '2 a 60 caracteres.';
    else out.nome = body.nome.trim();
  }
  if (!partial || body.gb !== undefined) {
    if (!isIntInRange(body.gb, 1, 1000)) fields.gb = 'Inteiro 1–1000.';
    else out.gb = body.gb;
  }
  // `precoCentavos` continua aceite como sinónimo do preço anual.
  const anual =
    body.precoAnualCentavos !== undefined ? body.precoAnualCentavos : body.precoCentavos;
  if (!partial || anual !== undefined) {
    if (!Number.isInteger(anual) || anual < 0 || anual > 1000000000) {
      fields.precoAnualCentavos = 'Inteiro em cêntimos (0 = por anunciar).';
    } else out.precoAnualCentavos = anual;
  }
  if (body.precoMensalCentavos !== undefined) {
    if (
      !Number.isInteger(body.precoMensalCentavos) ||
      body.precoMensalCentavos < 0 ||
      body.precoMensalCentavos > 1000000000
    ) {
      fields.precoMensalCentavos = 'Inteiro em cêntimos.';
    } else out.precoMensalCentavos = body.precoMensalCentavos;
  }
  if (body.descricao !== undefined) out.descricao = String(body.descricao).slice(0, 200);
  if (body.limites !== undefined) {
    if (typeof body.limites !== 'object' || body.limites === null) {
      fields.limites = 'Objeto com os limites por funcionalidade.';
    } else out.limites = body.limites;
  }
  if (body.inclui !== undefined) {
    if (typeof body.inclui !== 'object' || body.inclui === null) {
      fields.inclui = 'Objeto com o que o pacote inclui.';
    } else out.inclui = body.inclui;
  }
  if (body.moeda !== undefined) {
    if (!/^[A-Z]{3}$/.test(String(body.moeda))) fields.moeda = 'Código ISO de 3 letras.';
    else out.moeda = body.moeda;
  }
  if (body.ativo !== undefined) out.ativo = Boolean(body.ativo);
  if (body.ordem !== undefined) {
    if (!Number.isInteger(body.ordem)) fields.ordem = 'Inteiro.';
    else out.ordem = body.ordem;
  }
  return { fields, out };
}

export async function getPackagesAdmin(ctx) {
  return { status: 200, body: { packages: listPackages(ctx.db) } };
}

export async function postPackage(ctx) {
  const { fields, out } = packageFields(ctx.body);
  if (Object.keys(fields).length) throw errors.validationError('Dados do pacote inválidos.', fields);
  const pkg = createPackage(ctx.db, {
    nome: out.nome,
    descricao: out.descricao || '',
    gb: out.gb,
    precoAnualCentavos: out.precoAnualCentavos,
    precoMensalCentavos: out.precoMensalCentavos,
    moeda: out.moeda || 'AOA',
    ativo: out.ativo === undefined ? true : out.ativo,
    ordem: out.ordem ?? 0,
  });
  audit(ctx.db, {
    adminUserId: ctx.user.id,
    acao: 'pacote.criado',
    alvoTipo: 'pacote',
    alvoId: pkg.id,
    detalhe: { gb: pkg.gb },
  });
  return { status: 201, body: { package: pkg } };
}

export async function patchPackageRoute(ctx) {
  const { fields, out } = packageFields(ctx.body, { partial: true });
  if (Object.keys(fields).length) throw errors.validationError('Dados do pacote inválidos.', fields);
  const pkg = patchPackage(ctx.db, ctx.params.id, out);
  if (!pkg) throw errors.notFound('Pacote não encontrado.');
  audit(ctx.db, {
    adminUserId: ctx.user.id,
    acao: 'pacote.atualizado',
    alvoTipo: 'pacote',
    alvoId: pkg.id,
    detalhe: { ativo: pkg.ativo, gb: pkg.gb },
  });
  return { status: 200, body: { package: pkg } };
}

export async function deletePackageRoute(ctx) {
  if (!deletePackage(ctx.db, ctx.params.id)) throw errors.notFound('Pacote não encontrado.');
  audit(ctx.db, {
    adminUserId: ctx.user.id,
    acao: 'pacote.removido',
    alvoTipo: 'pacote',
    alvoId: ctx.params.id,
  });
  return { status: 204 };
}

// ---------- contas ----------

export async function getAccounts(ctx) {
  return {
    status: 200,
    body: listAccounts(ctx.db, {
      q: (ctx.query.get('q') || '').trim(),
      limit: clamp(ctx.query.get('limit'), 1, 200, 50),
      offset: clamp(ctx.query.get('offset'), 0, 1e9, 0),
    }),
  };
}

export async function patchAccount(ctx) {
  const { body } = ctx;
  let quotaBytes;
  if (body.quotaBytes === null) quotaBytes = null;
  else if (body.quotaBytes !== undefined) {
    if (!Number.isInteger(body.quotaBytes) || body.quotaBytes < 0 || body.quotaBytes > 1024 ** 4) {
      throw errors.validationError('Quota inválida.', { quotaBytes: 'Bytes inteiros ou null.' });
    }
    quotaBytes = body.quotaBytes;
  } else if (body.gb !== undefined) {
    if (!isIntInRange(body.gb, 1, 1000)) throw errors.validationError('Quota inválida.', { gb: 'Inteiro 1–1000.' });
    quotaBytes = body.gb * 1024 * 1024 * 1024;
  } else {
    throw errors.validationError('Indica a nova quota.', { quotaBytes: 'Obrigatório.' });
  }
  if (!setAccountQuota(ctx.db, ctx.params.id, quotaBytes)) throw errors.notFound('Conta não encontrada.');
  audit(ctx.db, {
    adminUserId: ctx.user.id,
    acao: 'conta.quota_alterada',
    alvoTipo: 'conta',
    alvoId: ctx.params.id,
    detalhe: { quotaBytes },
  });
  const accounts = listAccounts(ctx.db, { q: '', limit: 200, offset: 0 }).accounts;
  const conta = accounts.find((a) => a.id === ctx.params.id) || null;
  return { status: 200, body: { conta } };
}

export async function resetPassword(ctx) {
  const result = await resetAccountPassword({
    db: ctx.db,
    config: ctx.config,
    mailer: ctx.mailer,
    userId: ctx.params.id,
    adminId: ctx.user.id,
  });
  if (result.error === 'not_found') throw errors.notFound('Conta não encontrada.');
  return {
    status: 200,
    body: {
      entrega: { email: result.entregue ? 'enviado' : 'por_enviar', mensagem: result.mensagem },
    },
  };
}

// ---------- definições e auditoria ----------

export async function getSettings(ctx) {
  return { status: 200, body: settingsView(ctx.db) };
}

export async function patchSettings(ctx) {
  return { status: 200, body: updateSettings(ctx.db, ctx.body, ctx.user.id) };
}

export async function getAudit(ctx) {
  return {
    status: 200,
    body: auditEntries(ctx.db, {
      limit: clamp(ctx.query.get('limit'), 1, 500, 100),
      offset: clamp(ctx.query.get('offset'), 0, 1e9, 0),
    }),
  };
}
