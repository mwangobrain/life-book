// Ethical Will entregue a quem não tem o sistema (§19).
// O autor sela na aplicação (o texto é cifrado no dispositivo) e envia ao servidor o envelope,
// o email de quem recebe e a data. O servidor manda o primeiro email logo (explicação,
// palavra-passe a guardar e a data) e o segundo na data, com o link — sem conta nem instalação.
import { nowIso } from '../crypto.js';
import { errors } from '../errors.js';
import { isEmail, normalizeEmail } from '../http.js';
import { requireAdmin, requireUser } from './auth.js';
import {
  abreEnvelope,
  bindingDaRow,
  boasVindas,
  cartaPronta,
  cartaPublica,
  DATA_OK,
  envelopeValido,
  hoje,
  linkDaCarta,
  novaCarta,
  SEAL_KINDS,
  TOKEN_OK,
} from '../seals/index.js';

const limpo = (v, max) => String(v == null ? '' : v).trim().slice(0, max);

/** Limites do vídeo selado (§26.4): 10 MB em claro dão ~14 MB em base64. */
const MAX_MEDIA_BASE64 = 15000000;
const MIME_MEDIA = /^video\/(webm|mp4|quicktime|x-m4v|mpeg)/;

/** Um email que falha não pode perder a carta: fica «por enviar». */
async function tentarEnviar(ctx, mensagem) {
  try {
    return await ctx.mailer.send(mensagem);
  } catch {
    return { sent: false, reason: 'envio_falhou' };
  }
}

const minhaCarta = (ctx, id) => {
  const user = requireUser(ctx);
  const row = ctx.db.prepare('SELECT * FROM seals WHERE id = ? AND user_id = ?').get(id, user.id);
  if (!row) throw errors.notFound('Esta carta não existe.');
  return row;
};

/** Cria a carta e manda já o primeiro email com a palavra-passe. */
export async function criar(ctx) {
  const user = requireUser(ctx);
  const quotas = ctx.quotas();
  quotas.exigir('ethicalWillEmail');
  quotas.verificar('cartasEmail');
  const corpo = ctx.body || {};
  const recipient = limpo(corpo.recipient, 120);
  const recipientEmail = limpo(normalizeEmail(corpo.recipientEmail), 200);
  const openDate = limpo(corpo.openDate, 10);
  const kind = limpo(corpo.kind, 40) || 'ethical-will';
  const password = String(corpo.password || '');

  const campos = {};
  if (!recipient) campos.recipient = 'Indica a quem se destina.';
  if (!isEmail(recipientEmail)) campos.recipientEmail = 'Indica o email de quem recebe.';
  if (!DATA_OK.test(openDate)) campos.openDate = 'Escolhe a data de abertura.';
  else if (openDate < hoje()) campos.openDate = 'A data já passou.';
  if (!SEAL_KINDS[kind]) campos.kind = 'Tipo de carta desconhecido.';
  if (password.length < 8) campos.password = 'A palavra-passe precisa de pelo menos 8 caracteres.';
  if (!envelopeValido(corpo.envelope)) campos.envelope = 'O envelope cifrado está incompleto.';
  // Vídeo selado (§26.4): a cifra viaja junto, com o seu próprio envelope.
  const media = corpo.media || null;
  if (media !== null) {
    if (!media || typeof media !== 'object') campos.media = 'O vídeo selado está incompleto.';
    else if (String((media.envelope && media.envelope.ct) || '').length > MAX_MEDIA_BASE64) {
      campos.media = 'O vídeo passa do limite do envelope (10 MB).';
    } else if (!MIME_MEDIA.test(String(media.mimeType || ''))) {
      campos.media = 'O tipo do vídeo não é aceite.';
    } else if (!envelopeValido(media.envelope)) {
      campos.media = 'O envelope do vídeo está incompleto.';
    }
  }
  if (Object.keys(campos).length) {
    throw errors.validationError('Falta preencher a entrega da carta.', campos);
  }

  const perfil = ctx.db.prepare('SELECT email, display_name FROM users WHERE id = ?').get(user.id);
  const row = novaCarta({
    userId: user.id,
    ownerEmail: perfil ? perfil.email : '',
    kind,
    recipient,
    recipientEmail,
    sealedBy: limpo(corpo.sealedBy || (perfil && perfil.display_name), 120),
    sealedAt: limpo(corpo.sealedAt, 40) || nowIso(),
    openDate,
    envelope: corpo.envelope,
    media: media
      ? { mimeType: String(media.mimeType), envelope: JSON.stringify(media.envelope) }
      : null,
    titulo: limpo(corpo.titulo, 120),
  });
  ctx.db
    .prepare(
      `INSERT INTO seals (id, user_id, token, owner_email, kind, recipient, recipient_email,
        sealed_by, sealed_at, open_date, envelope, media_mime, media_envelope, titulo,
        created_at, welcome_estado, welcome_em, open_estado, open_em, opened_em, revoked_at)
       VALUES (@id, @user_id, @token, @owner_email, @kind, @recipient, @recipient_email,
        @sealed_by, @sealed_at, @open_date, @envelope, @media_mime, @media_envelope, @titulo,
        @created_at, @welcome_estado, @welcome_em, @open_estado, @open_em, @opened_em, @revoked_at)`,
    )
    .run(row);

  const mensagem = boasVindas({
    nome: recipient,
    autor: row.sealed_by || 'Alguém que gosta de ti',
    palavraPasse: password,
    openDate,
    video: Boolean(row.media_mime),
  });
  const envio = await tentarEnviar(ctx, { to: row.recipient_email, ...mensagem });
  if (envio.sent) {
    ctx.db
      .prepare("UPDATE seals SET welcome_estado = 'enviado', welcome_em = ? WHERE id = ?")
      .run(nowIso(), row.id);
  }

  quotas.registar('cartasEmail');
  const guardada = ctx.db.prepare('SELECT * FROM seals WHERE id = ?').get(row.id);
  return {
    status: 201,
    body: {
      seal: cartaPublica(guardada),
      link: linkDaCarta(ctx.config, guardada.token),
      entrega: envio.sent ? 'enviado' : 'por_enviar',
    },
  };
}

/** As cartas do autor. Sem envelopes. */
export function listar(ctx) {
  const user = requireUser(ctx);
  const linhas = ctx.db
    .prepare('SELECT * FROM seals WHERE user_id = ? ORDER BY created_at DESC')
    .all(user.id);
  return {
    status: 200,
    body: { seals: linhas.map(cartaPublica), openUrl: `${ctx.config.appPublicUrl}/envelope.html` },
  };
}

/** Reenvia o primeiro email. Prova a palavra-passe abrindo o envelope em memória. */
export async function reenviarBoasVindas(ctx) {
  const row = minhaCarta(ctx, ctx.params.id);
  if (row.revoked_at) throw errors.gone('Esta carta foi retirada.');
  const password = String((ctx.body || {}).password || '');
  if (password.length < 8) {
    throw errors.validationError('Indica a palavra-passe do envelope.', {
      password: 'A palavra-passe do envelope.',
    });
  }
  let texto;
  try {
    texto = abreEnvelope(JSON.parse(row.envelope), password, bindingDaRow(row));
  } catch {
    throw errors.validationError('Esta palavra-passe não abre o envelope.', {
      password: 'A palavra-passe não abre esta carta.',
    });
  }
  // O texto só serviu para provar a chave; não fica em memória nem em registo.
  texto = null;

  const mensagem = boasVindas({
    nome: row.recipient,
    autor: row.sealed_by || 'Alguém que gosta de ti',
    palavraPasse: password,
    openDate: row.open_date,
  });
  const envio = await tentarEnviar(ctx, { to: row.recipient_email, ...mensagem });
  if (envio.sent) {
    ctx.db
      .prepare("UPDATE seals SET welcome_estado = 'enviado', welcome_em = ? WHERE id = ?")
      .run(nowIso(), row.id);
  }
  // A carta também pode já ter vencido com o link por enviar: tenta-se agora.
  let link = 'por_enviar';
  if (row.open_date <= hoje() && row.open_estado === 'por_enviar') {
    const pronto = cartaPronta({
      nome: row.recipient,
      autor: row.sealed_by || 'Alguém que gosta de ti',
      openDate: row.open_date,
      link: linkDaCarta(ctx.config, row.token),
    });
    const envioLink = await tentarEnviar(ctx, { to: row.recipient_email, ...pronto });
    if (envioLink.sent) {
      ctx.db
        .prepare("UPDATE seals SET open_estado = 'enviado', open_em = ? WHERE id = ?")
        .run(nowIso(), row.id);
      link = 'enviado';
    }
  }
  return {
    status: 200,
    body: {
      entrega: envio.sent ? 'enviado' : 'por_enviar',
      link,
      seal: cartaPublica(ctx.db.prepare('SELECT * FROM seals WHERE id = ?').get(row.id)),
    },
  };
}

/** Retira a carta: o link deixa de abrir e o envelope é apagado. */
export function retirar(ctx) {
  const row = minhaCarta(ctx, ctx.params.id);
  ctx.db
    .prepare("UPDATE seals SET revoked_at = ?, envelope = '{}' WHERE id = ?")
    .run(nowIso(), row.id);
  return { status: 204 };
}

/** Página pública: metadados sempre; o envelope só a partir da data. */
export function publica(ctx) {
  const token = String(ctx.params.token || '');
  if (!TOKEN_OK.test(token)) throw errors.notFound();
  const row = ctx.db.prepare('SELECT * FROM seals WHERE token = ?').get(token);
  if (!row) throw errors.notFound('Esta carta não existe.');
  if (row.revoked_at) throw errors.gone('Quem escreveu retirou esta carta.');

  const aberta = hoje() >= row.open_date;
  const corpo = {
    recipient: row.recipient,
    kind: row.kind,
    sealedBy: row.sealed_by,
    sealedAt: row.sealed_at,
    openDate: row.open_date,
    ready: aberta,
    opened: Boolean(row.opened_em),
    comVideo: Boolean(row.media_mime),
    titulo: row.titulo || '',
  };
  if (aberta) {
    corpo.aad = bindingDaRow(row);
    corpo.envelope = JSON.parse(row.envelope);
  }
  return { status: 200, body: corpo };
}

/**
 * GET /api/v1/public/seals/:token/media — a cifra do vídeo, só depois da data.
 * O que sai é o envelope cifrado: sem a palavra-passe não se vê nada.
 */
export function midia(ctx) {
  const token = String(ctx.params.token || '');
  if (!TOKEN_OK.test(token)) throw errors.notFound();
  const row = ctx.db.prepare('SELECT * FROM seals WHERE token = ?').get(token);
  if (!row) throw errors.notFound('Este envelope não existe.');
  if (row.revoked_at) throw errors.gone('Quem escreveu retirou este envelope.');
  if (!row.media_envelope) throw errors.notFound('Este envelope não tem vídeo.');
  if (hoje() < row.open_date) {
    throw errors.forbidden('Este envelope ainda não abre.');
  }
  return {
    status: 200,
    body: {
      mimeType: row.media_mime,
      titulo: row.titulo || '',
      aad: bindingDaRow(row),
      envelope: JSON.parse(row.media_envelope),
    },
  };
}

/** O destinatário abriu a carta (o servidor não sabe se a palavra-passe estava certa). */
export function marcarAberta(ctx) {
  const token = String(ctx.params.token || '');
  if (!TOKEN_OK.test(token)) throw errors.notFound();
  const row = ctx.db.prepare('SELECT * FROM seals WHERE token = ?').get(token);
  if (!row) throw errors.notFound('Esta carta não existe.');
  if (!row.revoked_at && !row.opened_em && hoje() >= row.open_date) {
    ctx.db.prepare('UPDATE seals SET opened_em = ? WHERE id = ?').run(nowIso(), row.id);
  }
  return { status: 204 };
}

/** Arranque manual da entrega das cartas vencidas (verificação e cron externo). */
export async function entregarAgora(ctx) {
  requireAdmin(ctx);
  const { entregarVencidas } = await import('../seals/delivery.js');
  const resultado = await entregarVencidas({
    db: ctx.db,
    config: ctx.config,
    mailer: ctx.mailer,
  });
  return { status: 200, body: resultado };
}
