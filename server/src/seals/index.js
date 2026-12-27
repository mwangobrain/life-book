// Ethical Will e Cápsula do tempo entregues a quem não tem o sistema (§19).
// O servidor guarda o envelope cifrado (o texto nunca chega em claro) e os metadados.
// Na data escolhida manda o link de abertura; a palavra-passe viaja por email ao destinatário
// no momento em que a carta é selada — e nunca é guardada no servidor.
import crypto from 'node:crypto';
import { randomToken, randomId, nowIso } from '../crypto.js';
import { ehBase64 } from '../base64.js';

export const SEAL_KINDS = Object.freeze({
  'ethical-will': 'Ethical Will',
  'time-capsule': 'Cápsula do tempo',
  memories: 'Memórias para alguém',
});

/** Sal do domínio — igual ao de `app/src/core/crypto.js` (senão a chave não é a mesma). */
const DOMAIN_SALT = 'livro-vivo/envelope/v1|';
const ITERATIONS_MAX = 5000000;
/** Limite do texto cifrado de um envelope: 16 MB em base64 (vídeo selado, §26.4). */
export const MAX_ENVELOPE_BASE64 = 16000000;

export const TOKEN_OK = /^[A-Za-z0-9_-]{20,64}$/;
export const DATA_OK = /^\d{4}-\d{2}-\d{2}$/;

/** Data de hoje em UTC, no formato do contrato. */
export const hoje = (now = new Date()) => now.toISOString().slice(0, 10);

/** `2027-04-03` → `3 de abril de 2027` (como se escreve, não como se guarda). */
const MESES = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
];

export function dataPorExtenso(iso) {
  const m = DATA_OK.exec(String(iso || ''));
  if (!m) return String(iso || '');
  const [ano, mes, dia] = iso.split('-').map(Number);
  return `${dia} de ${MESES[mes - 1]} de ${ano}`;
}

/** O texto que prova a integridade do envelope: os mesmos campos, pela mesma ordem. */
export const bindingOf = ({ kind, recipient, openDate, sealedAt, sealedBy }) =>
  JSON.stringify(['livro-vivo/seal/1', kind, recipient, openDate || '', sealedAt, sealedBy || '']);

/** O mesmo texto de integridade, a partir de uma linha da base (nomes com underscore). */
export const bindingDaRow = (row) =>
  bindingOf({
    kind: row.kind,
    recipient: row.recipient,
    openDate: row.open_date,
    sealedAt: row.sealed_at,
    sealedBy: row.sealed_by,
  });

/** Valida a forma do envelope antes de o guardar. A chave não se vê aqui. */
export function envelopeValido(envelope) {
  if (!envelope || typeof envelope !== 'object') return false;
  const { v, iterations, salt, iv, ct } = envelope;
  if (v !== 1) return false;
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > ITERATIONS_MAX) return false;
  if (!ehBase64(salt, { min: 8, max: 4096 })) return false;
  if (!ehBase64(iv, { min: 8, max: 4096 })) return false;
  // Um envelope de vídeo chega aos 15 MB em base64 (contrato §26.4).
  if (!ehBase64(ct, { min: 8, max: MAX_ENVELOPE_BASE64 })) return false;
  return true;
}

/**
 * Abre o envelope só em memória, para provar que a palavra-passe é a certa
 * (usado antes de reenviar o email de boas-vindas). O texto não é guardado.
 */
export function abreEnvelope(envelope, password, aad) {
  const salt = Buffer.concat([Buffer.from(DOMAIN_SALT, 'utf8'), Buffer.from(envelope.salt, 'base64')]);
  const chave = crypto.pbkdf2Sync(
    Buffer.from(String(password).normalize('NFKC'), 'utf8'),
    salt,
    envelope.iterations,
    32,
    'sha256',
  );
  const decipher = crypto.createDecipheriv('aes-256-gcm', chave, Buffer.from(envelope.iv, 'base64'));
  decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(Buffer.from(envelope.ct, 'base64').subarray(-16));
  const ct = Buffer.from(envelope.ct, 'base64').subarray(0, -16);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
}

export function novaCarta({
  userId,
  ownerEmail,
  kind,
  recipient,
  recipientEmail,
  sealedAt,
  openDate,
  sealedBy,
  envelope,
  media = null,
  titulo = '',
}) {
  return {
    id: randomId('sl'),
    user_id: userId,
    token: randomToken(24),
    owner_email: String(ownerEmail || '').slice(0, 200),
    kind: SEAL_KINDS[kind] ? kind : 'ethical-will',
    recipient: String(recipient || '').slice(0, 120),
    recipient_email: String(recipientEmail || '').slice(0, 200),
    sealed_by: String(sealedBy || '').slice(0, 120),
    sealed_at: String(sealedAt || nowIso()),
    open_date: openDate,
    envelope: JSON.stringify(envelope),
    media_mime: media ? String(media.mimeType || '').slice(0, 80) : '',
    media_envelope: media ? String(media.envelope || '') : '',
    titulo: String(titulo || '').slice(0, 120),
    created_at: nowIso(),
    welcome_estado: 'por_enviar',
    welcome_em: '',
    open_estado: 'por_enviar',
    open_em: '',
    opened_em: '',
    revoked_at: null,
  };
}

export const linkDaCarta = (config, token) =>
  `${String(config.appPublicUrl || '').replace(/\/$/, '')}/envelope.html?t=${token}`;

/** Primeiro email: explica como isto funciona e entrega a palavra-passe. */
export function boasVindas({ nome, autor, palavraPasse, openDate, video = false }) {
  const quando = dataPorExtenso(openDate);
  return {
    subject: video ? `${autor} deixou-te um vídeo` : `${autor} deixou-te uma carta`,
    text: [
      `Olá ${nome || ''},`.replace('Olá ,', 'Olá,'),
      '',
      `${autor} deixou-te ${video ? 'um vídeo' : 'uma carta'} no O Livro Vivo, para abrires no dia que escolheu.`,
      '',
      `Guarda esta palavra-passe. É ela que abre ${video ? 'o vídeo' : 'a carta'} — o email, sozinho, não abre nada:`,
      `  ${palavraPasse}`,
      '',
      `${video ? 'O vídeo' : 'A carta'} abre a ${quando}. Nesse dia recebes outra mensagem, com o link para ${video ? 'o veres' : 'a leres'}.`,
      '',
      'Não precisas de instalar nada nem de criar conta: o link abre no browser.',
      '',
      'Se a palavra-passe se perder, a carta não abre para ninguém — nem para nós. Guarda-a num sítio seguro.',
      '',
      'O Livro Vivo',
    ].join('\n'),
  };
}

/** Segundo email: na data, o link de abertura. */
export function cartaPronta({ nome, autor, openDate, link, video = false }) {
  return {
    subject: video ? `O vídeo de ${autor} já pode ser visto` : `A carta de ${autor} já pode ser aberta`,
    text: [
      `Olá ${nome || ''},`.replace('Olá ,', 'Olá,'),
      '',
      `${video ? 'O vídeo' : 'A carta'} que ${autor} te deixou abre hoje, ${dataPorExtenso(openDate)}.`,
      '',
      'Abre aqui:',
      link,
      '',
      'Vais precisar da palavra-passe que recebeste no primeiro email, quando a carta foi selada. Sem ela, o link não mostra nada.',
      '',
      'O Livro Vivo',
    ].join('\n'),
  };
}

/** O que o autor vê de cada carta sua. Sem envelope, sem palavra-passe. */
export function cartaPublica(row) {
  return {
    id: row.id,
    kind: row.kind,
    recipient: row.recipient,
    recipientEmail: row.recipient_email,
    openDate: row.open_date,
    sealedAt: row.sealed_at,
    sealedBy: row.sealed_by,
    welcome: row.welcome_estado,
    open: row.open_estado,
    openedAt: row.opened_em || null,
    revoked: Boolean(row.revoked_at),
  };
}
