// Email de entrega de credenciais (§15) — SMTP configurado por variáveis de ambiente.
// Sem SMTP configurado o envio devolve { sent: false }; o painel mostra a mensagem pronta
// e o pedido fica «por enviar». Nunca se escreve a palavra-passe temporária em logs.
import net from 'node:net';
import tls from 'node:tls';
import crypto from 'node:crypto';

/** Nome de exibição e endereço numa única linha `From`. */
function fromHeader(config) {
  const name = String(config.smtpFromName || '').trim();
  if (!name) return config.smtpFrom;
  return `${encodeHeader(name)} <${config.smtpFrom}>`;
}

/** Cabeçalho com acentos: base64 (RFC 2047) quando precisa. */
function encodeHeader(value) {
  const text = String(value ?? '');
  // eslint-disable-next-line no-control-regex
  return /^[\x20-\x7E]*$/.test(text) ? text : `=?UTF-8?B?${Buffer.from(text, 'utf8').toString('base64')}?=`;
}

/** Mensagem MIME mínima, corpo em base64 para não estragar acentos nem quebras. */
export function buildMessage(config, { to, subject, text }) {
  const body = Buffer.from(String(text), 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n');
  const domain = String(config.smtpFrom || 'livro-vivo.local').split('@')[1] || 'livro-vivo.local';
  return [
    `From: ${fromHeader(config)}`,
    `To: ${to}`,
    `Subject: ${encodeHeader(subject)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${crypto.randomUUID()}@${domain}>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    body,
  ].join('\r\n');
}

/** Leitor de respostas SMTP: junta linhas até uma que comece por «NNN ». */
function createReader(socket) {
  let buffer = '';
  let lines = [];
  let pending = null;
  const queue = [];
  const settle = (value) => {
    if (pending) {
      const resolve = pending;
      pending = null;
      resolve(value);
    } else {
      queue.push(value);
    }
  };
  const drain = () => {
    let idx = buffer.indexOf('\r\n');
    while (idx >= 0) {
      const line = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      lines.push(line);
      if (/^\d{3} /.test(line)) {
        const resposta = { code: Number(line.slice(0, 3)), text: lines.join('\n') };
        lines = [];
        settle(resposta);
      }
      idx = buffer.indexOf('\r\n');
    }
  };
  socket.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    drain();
  });
  return {
    read: () => (queue.length ? Promise.resolve(queue.shift()) : new Promise((res) => (pending = res))),
  };
}

const connectEvent = (socket, secure) =>
  new Promise((resolve, reject) => {
    const ok = secure ? 'secureConnect' : 'connect';
    socket.once(ok, resolve);
    socket.once('error', reject);
    setTimeout(() => reject(new Error('SMTP: ligação demorou demasiado tempo.')), 15000).unref?.();
  });

async function talk(send, expect, timeoutMs) {
  const resposta = await Promise.race([
    send(),
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error('SMTP: resposta demorou demasiado tempo.')), timeoutMs),
    ),
  ]);
  if (!expect.includes(resposta.code)) {
    throw new Error(`SMTP: resposta inesperada (${resposta.code}).`);
  }
  return resposta;
}

/** Conversa SMTP mínima: EHLO, STARTTLS/AUTH quando necessário, MAIL/RCPT/DATA. */
export async function sendViaSmtp(config, message, envelope) {
  const {
    smtpHost: host,
    smtpPort: port,
    smtpSecure: secure,
    smtpUser: user,
    smtpPass: pass,
    smtpTimeoutMs: timeoutMs,
  } = config;
  let socket = secure
    ? tls.connect({ host, port, servername: host })
    : net.connect({ host, port });
  await connectEvent(socket, secure);
  socket.on('error', () => {});

  try {
    let reader = createReader(socket);
    const send = (line) => {
      socket.write(`${line}\r\n`);
      return reader.read();
    };
    const write = async (line, expect) => talk(() => send(line), expect, timeoutMs);

    await talk(() => reader.read(), [220], timeoutMs);
    const heloDomain = config.smtpFrom.split('@')[1] || 'livro-vivo.local';
    const ehlo = await write(`EHLO ${heloDomain}`, [250]);
    let caps = ehlo.text.toUpperCase();
    let writeAuth = write;

    if (!secure && caps.includes('STARTTLS')) {
      await write('STARTTLS', [220]);
      socket = tls.connect({ socket, servername: host });
      await connectEvent(socket, true);
      reader = createReader(socket);
      const sendSecure = (line) => {
        socket.write(`${line}\r\n`);
        return reader.read();
      };
      const afterTls = await talk(() => sendSecure(`EHLO ${heloDomain}`), [250], timeoutMs);
      caps = afterTls.text.toUpperCase();
      writeAuth = (line, expect) => talk(() => sendSecure(line), expect, timeoutMs);
    }

    if (user && pass) {
      if (caps.includes('PLAIN')) {
        const token = Buffer.from(`\u0000${user}\u0000${pass}`, 'utf8').toString('base64');
        await writeAuth(`AUTH PLAIN ${token}`, [235]);
      } else {
        await writeAuth('AUTH LOGIN', [334]);
        await writeAuth(Buffer.from(user, 'utf8').toString('base64'), [334]);
        await writeAuth(Buffer.from(pass, 'utf8').toString('base64'), [235]);
      }
    }

    await writeAuth(`MAIL FROM:<${envelope.from}>`, [250]);
    await writeAuth(`RCPT TO:<${envelope.to}>`, [250, 251]);
    await writeAuth('DATA', [354]);
    const stuffed = message.replace(/\r\n\./g, '\r\n..');
    const terminated = stuffed.endsWith('\r\n') ? `${stuffed}.` : `${stuffed}\r\n.`;
    await talk(() => {
      socket.write(`${terminated}\r\n`);
      return reader.read();
    }, [250], timeoutMs);
    await writeAuth('QUIT', [221]).catch(() => {});
    return { sent: true };
  } finally {
    socket.destroy();
  }
}

/**
 * Emissor injetável: nos testes passa-se `transport` e nada toca na rede.
 * @param {object} config
 * @param {{transport?: (msg: {to: string, subject: string, text: string}) => Promise<void>}} [options]
 */
export function createMailer(config, { transport = null } = {}) {
  const configured = Boolean(config.smtpHost && config.smtpFrom);
  return {
    configured,
    async send({ to, subject, text }) {
      if (transport) {
        await transport({ to, subject, text });
        return { sent: true };
      }
      if (!configured) return { sent: false, reason: 'smtp_nao_configurado' };
      const message = buildMessage(config, { to, subject, text });
      await sendViaSmtp(config, message, { from: config.smtpFrom, to });
      return { sent: true };
    },
  };
}

/** Mensagem de entrega: conta criada, palavra-passe temporária, pacote e validade. */
export function credentialsEmail({
  nome,
  email,
  referencia,
  plano = '',
  ciclo = 'anual',
  validoAte = '',
  gb,
  palavraPasse,
  appUrl,
  licenca,
}) {
  const validade = validoAte
    ? `A licença ${
        ciclo === 'mensal' ? 'mensal' : 'anual'
      } é válida até ${new Date(validoAte).toLocaleDateString('pt-PT')}.`
    : '';
  const linhas = [
    `Olá ${nome},`,
    '',
    `O teu pedido ${referencia} foi aprovado. A conta do O Livro Vivo está criada para ${email}.`,
    '',
    'Credenciais de entrada:',
    `  Email: ${email}`,
    `  Palavra-passe temporária: ${palavraPasse}`,
    '',
    `Entra em ${appUrl}, liga a conta em «Os meus dados» e troca a palavra-passe temporária.`,
    '',
    `O teu pacote é o ${plano || 'que escolheste'}, com ${gb} GB de sincronização cifrada. ${validade}`.trim(),
    'O conteúdo do teu livro é cifrado neste dispositivo: nem nós conseguimos lê-lo.',
    '',
    'Código de licença (guarda-o; é pessoal e não se transfere):',
    licenca || '(segue na mensagem do administrador)',
    '',
    'Bem-vindo.',
    'O Livro Vivo',
  ];
  return {
    subject: `O Livro Vivo — credenciais do pedido ${referencia}`,
    text: linhas.join('\n'),
  };
}

/** Segunda mensagem: reposição de palavra-passe pelo administrador. */
export function resetEmail({ nome, email, palavraPasse, appUrl }) {
  return {
    subject: 'O Livro Vivo — nova palavra-passe temporária',
    text: [
      `Olá ${nome || email},`,
      '',
      'O administrador repôs a palavra-passe da tua conta. Os teus dados não foram lidos nem alterados: o conteúdo do livro continua cifrado no teu dispositivo.',
      '',
      'Credenciais de entrada:',
      `  Email: ${email}`,
      `  Palavra-passe temporária: ${palavraPasse}`,
      '',
      `Entra em ${appUrl}, liga a conta em «Os meus dados» e troca a palavra-passe temporária.`,
      '',
      'O Livro Vivo',
    ].join('\n'),
  };
}
