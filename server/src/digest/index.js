// A pergunta da semana (§23): uma pergunta por email, uma vez por semana, a quem pedir.
// O email sai da mesma máquina que serve a API e é escrito à mão — sem imagens nem
// rastreadores. Sem SMTP configurado nada sai (o pedido fica ligado e volta a tentar).
import { nowIso } from '../crypto.js';

/**
 * As perguntas que rodam. São as mesmas ideias das perguntas da app, escritas para
 * chegarem sozinhas num email: curtas, concretas e sempre sobre a vida de quem lê.
 */
export const PERGUNTAS = Object.freeze([
  'Qual é a primeira casa de que te lembras? O que havia à porta?',
  'Quem foi a primeira pessoa que te fez rir até doer a barriga?',
  'Qual foi o trabalho mais duro que já fizeste? O que aprendeste nele?',
  'De que dia da tua infância te lembras com mais cheiro?',
  'Quem te ensinou a fazer alguma coisa com as mãos? O que foi?',
  'Qual foi a viagem que mudou a forma como vês o mundo?',
  'Que canção te leva sempre ao mesmo sítio? Onde é?',
  'Qual foi a decisão que tomaste num só dia e que mudou tudo?',
  'Quem te disse uma coisa que ainda hoje te guia?',
  'O que é que a tua família nunca falava? O que descobriste depois?',
  'Qual foi o maior susto que passaste? Como acabou?',
  'Que objeto guardas de alguém que já morreu? Porquê esse?',
  'Como era a tua mesa à hora da refeição quando eras pequeno?',
  'Que professor ou patrão te marcou — para o bem ou para o mal?',
  'Qual foi a primeira vez que te sentiste adulto?',
  'Que lugar, se lá voltares, te faz sentir em casa?',
  'Que promessa fizeste a ti mesmo e cumpriste?',
  'O que fazias nos dias de chuva quando eras criança?',
  'Quem foi o teu melhor amigo aos quinze anos? O que aconteceu?',
  'Qual foi o erro que repetiste mais vezes?',
  'Que coisa fizeste só por coragem e voltarias a fazer?',
  'Qual é a história que a tua família conta sempre que se junta?',
  'O que dirias à pessoa que eras aos vinte anos?',
  'Que dia da tua vida adulta gostarias de viver outra vez?',
  'O que guardas numa gaveta que ninguém sabe?',
  'De quem te despediste sem dizer tudo?',
  'Qual foi a maior alegria que deste a alguém?',
  'O que é que te custa perdoar? E o que já perdoaste?',
]);

/** A pergunta certa para quem já recebeu `enviados` emails: roda, nunca repete antes de dar a volta. */
export const perguntaDaVez = (enviados = 0) =>
  PERGUNTAS[Math.max(0, Number(enviados) || 0) % PERGUNTAS.length];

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

/** Data por extenso, em português de Portugal. */
export const dataPorExtenso = (data) =>
  `${data.getDate()} de ${MESES[data.getMonth()]} de ${data.getFullYear()}`;

/**
 * A próxima segunda-feira às 9h UTC (10h em Luanda). Se hoje for segunda antes disso, é hoje.
 * @param {Date} [now]
 */
export function proximaSegunda(now = new Date()) {
  const proxima = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 9, 0, 0, 0),
  );
  // getUTCDay(): 0 = domingo, 1 = segunda.
  const dias = (1 - proxima.getUTCDay() + 7) % 7;
  proxima.setUTCDate(proxima.getUTCDate() + dias);
  if (proxima.getTime() <= now.getTime()) proxima.setUTCDate(proxima.getUTCDate() + 7);
  return proxima;
}

/** O email da semana: uma pergunta, um botão, uma linha para desligar. */
export function emailDaSemana({ nome = '', pergunta, link, enviados = 0 }) {
  const tratamento = nome ? `Olá, ${nome}.` : 'Olá.';
  const text = [
    tratamento,
    '',
    'Uma pergunta para esta semana:',
    '',
    `«${pergunta}»`,
    '',
    'Podes responder por escrito ou falar — a app transcreve. Basta uma memória curta; o livro cresce assim.',
    '',
    link,
    '',
    `Esta é a pergunta ${enviados + 1} que te envio. Podes desligar em «Os meus dados → Uma pergunta por semana».`,
    '',
    'O Livro Vivo',
  ].join('\n');
  return { subject: 'Uma pergunta para esta semana — O Livro Vivo', text };
}

/** Quem tem a pergunta da semana ligada e já passou da hora. */
export function digestVencidos(db, now = new Date()) {
  return db
    .prepare(
      `SELECT d.user_id AS user_id, d.email AS email, d.enviados AS enviados, d.next_at AS next_at,
              u.display_name AS nome
         FROM digests d
         JOIN users u ON u.id = d.user_id
        WHERE d.enabled = 1 AND d.next_at <= ?
        ORDER BY d.next_at ASC`,
    )
    .all(now.toISOString());
}

/**
 * Envia a pergunta da semana a quem já a devia ter recebido.
 * @returns {Promise<{enviadas: number, porEnviar: number}>}
 */
export async function enviarPerguntasVencidas({ db, config, mailer, now = new Date() }) {
  const vencidos = digestVencidos(db, now);
  let enviadas = 0;
  let porEnviar = 0;
  for (const row of vencidos) {
    const pergunta = perguntaDaVez(row.enviados);
    const mensagem = emailDaSemana({
      nome: row.nome || '',
      pergunta,
      link: config.appPublicUrl || 'https://livro-vivo-app.onrender.com',
      enviados: row.enviados,
    });
    let sent = false;
    try {
      sent = (await mailer.send({ to: row.email, ...mensagem })).sent;
    } catch {
      sent = false;
    }
    if (sent) {
      db.prepare(
        `UPDATE digests
            SET enviados = enviados + 1, last_sent_at = ?, next_at = ?, updated_at = ?
          WHERE user_id = ?`,
      ).run(nowIso(), proximaSegunda(now).toISOString(), nowIso(), row.user_id);
      enviadas += 1;
    } else {
      // Sem SMTP: tenta outra vez dentro de um dia, sem marcar como enviada.
      const amanha = new Date(now.getTime() + 24 * 60 * 60 * 1000);
      db.prepare('UPDATE digests SET next_at = ?, updated_at = ? WHERE user_id = ?').run(
        amanha.toISOString(),
        nowIso(),
        row.user_id,
      );
      porEnviar += 1;
    }
  }
  return { enviadas, porEnviar };
}

/**
 * Liga o envio periódico. Devolve a função que o desliga.
 * @param {{db: object, config: object, mailer: object, intervaloMs?: number}} opcoes
 */
export function ligarDigest({ db, config, mailer, intervaloMs }) {
  const ms = intervaloMs ?? Math.max(1, config.digestCheckMinutes) * 60 * 1000;
  const correr = () =>
    enviarPerguntasVencidas({ db, config, mailer }).catch((erro) => {
      console.error(`Pergunta da semana falhou: ${erro.message}`);
    });
  correr();
  const timer = setInterval(correr, ms);
  timer.unref?.();
  return () => clearInterval(timer);
}
