// Colaboração à distância (§18) — links públicos, memórias enviadas e a aprovação do autor.
// Os links não precisam de conta: é isso que permite a uma pessoa escrever sem instalar nada.
import fs from 'node:fs';
import path from 'node:path';
import { nowIso, randomId } from '../crypto.js';
import { errors } from '../errors.js';
import { isEmail, isNonEmptyString, normalizeEmail } from '../http.js';
import { requireUser } from './auth.js';
import { agradecimento, convite, linkUrl, novoLink, TOKEN_OK } from '../collab/index.js';

const MEDIA_TIPOS = Object.freeze({
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
});

const limpo = (v, max) => String(v == null ? '' : v).trim().slice(0, max);

/**
 * Um email que falha não pode derrubar a memória nem o convite: fica «por enviar».
 * (Acontece quando o SMTP está sem palavra-passe ou o fornecedor recusa.)
 */
async function tentarEnviar(ctx, mensagem) {
  try {
    return await ctx.mailer.send(mensagem);
  } catch {
    return { sent: false, reason: 'envio_falhou' };
  }
}

function linkValido(ctx, token) {
  if (!TOKEN_OK.test(String(token || ''))) throw errors.notFound();
  const row = ctx.db.prepare('SELECT * FROM collab_links WHERE token = ?').get(String(token));
  if (!row || row.revoked_at) throw errors.notFound();
  if (row.expires_at < nowIso()) throw errors.gone('Este link já expirou. Pede um novo a quem te convidou.');
  return row;
}

function pastaDeMedia(config) {
  const pasta = path.join(config.dataDir, 'collab');
  fs.mkdirSync(pasta, { recursive: true });
  return pasta;
}

/** Guarda a imagem enviada (base64) e devolve o caminho relativo. */
function guardarMedia(config, id, base64, mimeType) {
  const extensao = MEDIA_TIPOS[mimeType];
  if (!extensao) {
    throw errors.validationError('Formato de imagem não aceite.', {
      media: 'Aceitamos JPG, PNG ou WebP.',
    });
  }
  const dados = Buffer.from(String(base64 || ''), 'base64');
  if (!dados.length) throw errors.validationError('A imagem veio vazia.', { media: 'Falta o ficheiro.' });
  if (dados.length > config.collabMaxFileBytes) {
    const mb = Math.round(config.collabMaxFileBytes / (1024 * 1024));
    throw errors.payloadTooLarge(`A imagem pode ter até ${mb} MB.`);
  }
  const nome = `${id}.${extensao}`;
  fs.writeFileSync(path.join(pastaDeMedia(config), nome), dados);
  return nome;
}

function publicLinkInfo(row) {
  return {
    id: row.id,
    token: row.token,
    url: linkUrl(row.__config, row.token),
    question: row.question,
    stage: row.stage,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    revoked: Boolean(row.revoked_at),
  };
}

export async function createLink(ctx) {
  const user = requireUser(ctx);
  // Links ativos contam para o pacote: um link aberto é uma pessoa que pode enviar.
  const quotas = ctx.quotas();
  quotas.exigir('colaboracaoRemota');
  const plano = quotas.plano();
  const limite = plano && plano.limites ? plano.limites.linksColaboracao : null;
  if (limite !== null && limite !== undefined) {
    const ativos = ctx.db
      .prepare(
        `SELECT COUNT(*) AS n FROM collab_links
          WHERE user_id = ? AND revoked_at IS NULL AND expires_at >= ?`,
      )
      .get(user.id, nowIso()).n;
    if (ativos >= limite) {
      throw errors.planLimit({
        funcionalidade: 'linksColaboracao',
        descricao: 'links de colaboração ativos',
        limite,
        plano: plano.nome,
      });
    }
  }
  const corpo = ctx.body || {};
  const perfil = ctx.db
    .prepare('SELECT display_name FROM users WHERE id = ?')
    .get(user.id);
  const row = novoLink({
    userId: user.id,
    ownerName: limpo(corpo.ownerName || (perfil && perfil.display_name), 120),
    stage: limpo(corpo.stage, 40),
    question: limpo(corpo.question, 300),
    days: ctx.config.collabLinkDays,
  });
  if (!row.owner_name) {
    throw errors.validationError('Falta o teu nome para o convite.', {
      ownerName: 'É o nome que quem colabora vai ver.',
    });
  }
  ctx.db
    .prepare(
      `INSERT INTO collab_links (id, user_id, token, owner_name, stage, question, created_at, expires_at, revoked_at)
       VALUES (@id, @user_id, @token, @owner_name, @stage, @question, @created_at, @expires_at, @revoked_at)`,
    )
    .run(row);
  row.__config = ctx.config;
  return { status: 201, body: { link: publicLinkInfo(row) } };
}

export async function listLinks(ctx) {
  const user = requireUser(ctx);
  const rows = ctx.db
    .prepare(
      `SELECT l.*, (
         SELECT COUNT(*) FROM collab_submissions s WHERE s.link_id = l.id AND s.status = 'pending'
       ) AS pending
       FROM collab_links l WHERE l.user_id = ? ORDER BY l.created_at DESC`,
    )
    .all(user.id);
  return {
    status: 200,
    body: {
      links: rows.map((row) => {
        row.__config = ctx.config;
        return { ...publicLinkInfo(row), pending: row.pending };
      }),
    },
  };
}

export async function revokeLink(ctx) {
  const user = requireUser(ctx);
  const row = ctx.db
    .prepare('SELECT * FROM collab_links WHERE id = ? AND user_id = ?')
    .get(ctx.params.id, user.id);
  if (!row) throw errors.notFound();
  ctx.db.prepare('UPDATE collab_links SET revoked_at = ? WHERE id = ?').run(nowIso(), row.id);
  return { status: 200, body: { revoked: true } };
}

/** O que a página pública mostra antes de escrever. */
export async function publicLink(ctx) {
  const row = linkValido(ctx, ctx.params.token);
  return {
    status: 200,
    body: {
      ownerName: row.owner_name,
      question: row.question,
      stage: row.stage,
      expiresAt: row.expires_at,
    },
  };
}

/** Transcrição no editor público: o áudio não fica guardado. */
export async function transcribePublic(ctx) {
  const row = linkValido(ctx, ctx.params.token);
  const corpo = ctx.body || {};
  const mimeType = String(corpo.mimeType || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  const audio = String(corpo.audio || '')
    .replace(/^data:[^,]*,/, '')
    .replace(/\s+/g, '');
  if (!audio) throw errors.validationError('Falta o áudio.', { audio: 'Envia a gravação em base64.' });
  const bytes = Math.floor((audio.length * 3) / 4);
  if (bytes > ctx.config.transcribeMaxBytes) {
    throw errors.payloadTooLarge('A gravação é maior do que o limite. Manda um trecho mais curto.');
  }
  const { texto } = await ctx.voz.transcrever({ audioBase64: audio, mimeType });
  return { status: 200, body: { texto } };
}

export async function submit(ctx) {
  const row = linkValido(ctx, ctx.params.token);
  const corpo = ctx.body || {};

  const autor = limpo(corpo.authorName, 120);
  const email = normalizeEmail(corpo.authorEmail);
  const titulo = limpo(corpo.title, 160);
  const texto = limpo(corpo.narrative, 20000);

  const campos = {};
  if (!autor) campos.authorName = 'Diz quem és.';
  if (!isEmail(email)) campos.authorEmail = 'Precisamos de um email para te agradecer.';
  if (!titulo) campos.title = 'Dá um título à memória.';
  if (!isNonEmptyString(texto, 1, 20000)) campos.narrative = 'Escreve ou dita a memória.';
  if (Object.keys(campos).length) throw errors.validationError('Faltam dados.', campos);

  const id = randomId('cs', 12);
  let media = null;
  if (corpo.image) {
    media = guardarMedia(
      ctx.config,
      id,
      corpo.image,
      String(corpo.imageType || '')
        .split(';')[0]
        .trim()
        .toLowerCase(),
    );
  }

  ctx.db
    .prepare(
      `INSERT INTO collab_submissions
        (id, link_id, user_id, author_name, author_email, title, narrative, transcribed,
         media_type, media_name, media_path, status, created_at, reviewed_at, thanks_sent_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, NULL, NULL)`,
    )
    .run(
      id,
      row.id,
      row.user_id,
      autor,
      email,
      titulo,
      texto,
      corpo.transcribed ? 1 : 0,
      media ? String(corpo.imageType || '').split(';')[0] : null,
      media ? limpo(corpo.imageName, 120) || 'fotografia' : null,
      media,
      nowIso(),
    );

  return { status: 201, body: { received: true, id } };
}

/** O colaborador convida outra pessoa a partilhar memórias com o autor. */
export async function invite(ctx) {
  const row = linkValido(ctx, ctx.params.token);
  const corpo = ctx.body || {};
  const convidador = limpo(corpo.inviterName, 120);
  const mensagem = limpo(corpo.message, 500);
  const emails = Array.isArray(corpo.emails) ? corpo.emails : [];
  const validos = [...new Set(emails.map((e) => normalizeEmail(e)).filter((e) => isEmail(e)))].slice(0, 5);
  if (!convidador) {
    throw errors.validationError('Diz o teu nome para o convite.', { inviterName: 'É o nome que a pessoa vai ver.' });
  }
  if (!validos.length) {
    throw errors.validationError('Indica pelo menos um email.', { emails: 'Um email por linha.' });
  }

  const url = linkUrl(ctx.config, row.token);
  let enviados = 0;
  let porEnviar = 0;
  for (const email of validos) {
    const { assunto, texto } = convite({
      convidador,
      autor: row.owner_name,
      link: url,
      mensagem,
    });
    const resultado = await tentarEnviar(ctx, { to: email, subject: assunto, text: texto });
    ctx.db
      .prepare(
        'INSERT INTO collab_invites (id, link_id, email, sent_at, sent) VALUES (?, ?, ?, ?, ?)',
      )
      .run(randomId('ci', 9), row.id, email, nowIso(), resultado.sent ? 1 : 0);
    if (resultado.sent) enviados += 1;
    else porEnviar += 1;
  }
  return { status: 200, body: { sent: enviados, pending: porEnviar } };
}

export async function listSubmissions(ctx) {
  const user = requireUser(ctx);
  const estado = ctx.query && ctx.query.status ? String(ctx.query.status) : 'pending';
  const permitidos = ['pending', 'approved', 'rejected', 'all'];
  if (!permitidos.includes(estado)) {
    throw errors.validationError('Estado desconhecido.', { status: permitidos.join(', ') });
  }
  const where = estado === 'all' ? '' : 'AND s.status = ?';
  const params = estado === 'all' ? [user.id] : [user.id, estado];
  const rows = ctx.db
    .prepare(
      `SELECT s.*, l.owner_name, l.stage FROM collab_submissions s
       JOIN collab_links l ON l.id = s.link_id
       WHERE s.user_id = ? ${where} ORDER BY s.created_at DESC LIMIT 100`,
    )
    .all(...params);
  return {
    status: 200,
    body: {
      submissions: rows.map((row) => ({
        id: row.id,
        authorName: row.author_name,
        title: row.title,
        narrative: row.narrative,
        transcribed: Boolean(row.transcribed),
        hasImage: Boolean(row.media_path),
        status: row.status,
        stage: row.stage || '',
        createdAt: row.created_at,
        reviewedAt: row.reviewed_at,
        thanked: Boolean(row.thanks_sent_at),
      })),
    },
  };
}

/** A imagem só se lê enquanto a memória está à espera; depois de decidida, apaga-se. */
export async function submissionMedia(ctx) {
  const user = requireUser(ctx);
  const row = ctx.db
    .prepare('SELECT * FROM collab_submissions WHERE id = ? AND user_id = ?')
    .get(ctx.params.id, user.id);
  if (!row || !row.media_path) throw errors.notFound();
  const caminho = path.join(pastaDeMedia(ctx.config), path.basename(row.media_path));
  if (!fs.existsSync(caminho)) throw errors.notFound();
  const dados = fs.readFileSync(caminho);
  return {
    status: 200,
    body: {
      base64: dados.toString('base64'),
      mimeType: row.media_type || 'image/jpeg',
      name: row.media_name || 'fotografia',
    },
  };
}

export async function reviewSubmission(ctx) {
  const user = requireUser(ctx);
  const corpo = ctx.body || {};
  const decisao = String(corpo.decision || '');
  if (!['approve', 'reject'].includes(decisao)) {
    throw errors.validationError('Decisão desconhecida.', { decision: 'approve ou reject' });
  }
  const row = ctx.db
    .prepare(
      `SELECT s.*, l.owner_name FROM collab_submissions s
       JOIN collab_links l ON l.id = s.link_id
       WHERE s.id = ? AND s.user_id = ?`,
    )
    .get(ctx.params.id, user.id);
  if (!row) throw errors.notFound();
  if (row.status !== 'pending') {
    throw errors.conflict('Esta memória já foi revista.');
  }

  const estado = decisao === 'approve' ? 'approved' : 'rejected';
  let agradeceu = false;
  if (decisao === 'approve') {
    const { assunto, texto } = agradecimento({
      nome: row.author_name,
      autor: row.owner_name || 'o autor do livro',
      titulo: row.title,
    });
    const resultado = await tentarEnviar(ctx, {
      to: row.author_email,
      subject: assunto,
      text: texto,
    });
    agradeceu = resultado.sent;
  }

  ctx.db
    .prepare(
      'UPDATE collab_submissions SET status = ?, reviewed_at = ?, thanks_sent_at = ? WHERE id = ?',
    )
    .run(estado, nowIso(), agradeceu ? nowIso() : null, row.id);

  // A imagem sai do servidor assim que a decisão está tomada.
  if (row.media_path) {
    const caminho = path.join(pastaDeMedia(ctx.config), path.basename(row.media_path));
    try {
      fs.unlinkSync(caminho);
    } catch {
      /* já não estava lá */
    }
    ctx.db.prepare('UPDATE collab_submissions SET media_path = NULL WHERE id = ?').run(row.id);
  }

  return {
    status: 200,
    body: { status: estado, thanked: agradeceu, email: row.author_email },
  };
}
