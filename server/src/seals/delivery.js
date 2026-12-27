// Entrega das cartas na data escolhida (§19).
// Corre ao arrancar e de tempos a tempos: quem escolhe uma data não pode depender de alguém
// abrir a aplicação nesse dia. No plano gratuito o servidor adormece — as cartas saem
// quando ele acorda (o atraso nunca passa do próximo arranque).
import { nowIso } from '../crypto.js';
import { cartaPronta, dataPorExtenso, hoje, linkDaCarta } from './index.js';

/** Cartas cuja data já chegou e cujo link ainda não seguiu. */
export function cartasVencidas(db, now = new Date()) {
  return db
    .prepare(
      `SELECT * FROM seals
        WHERE open_estado = 'por_enviar' AND revoked_at IS NULL AND open_date <= ?
        ORDER BY open_date ASC`,
    )
    .all(hoje(now));
}

/**
 * Envia o link de todas as cartas vencidas.
 * @returns {Promise<{enviadas: number, porEnviar: number}>}
 */
export async function entregarVencidas({ db, config, mailer, now = new Date() }) {
  const vencidas = cartasVencidas(db, now);
  let enviadas = 0;
  let porEnviar = 0;
  for (const row of vencidas) {
    const mensagem = cartaPronta({
      nome: row.recipient,
      autor: row.sealed_by || 'Alguém que te quer bem',
      openDate: row.open_date,
      link: linkDaCarta(config, row.token),
    });
    let sent = false;
    try {
      sent = (await mailer.send({ to: row.recipient_email, ...mensagem })).sent;
    } catch {
      sent = false;
    }
    if (sent) {
      db.prepare("UPDATE seals SET open_estado = 'enviado', open_em = ? WHERE id = ?").run(
        nowIso(),
        row.id,
      );
      enviadas += 1;
    } else {
      porEnviar += 1;
    }
  }
  return { enviadas, porEnviar };
}

/**
 * Liga a entrega periódica. Devolve a função que a desliga.
 * @param {{db: object, config: object, mailer: object, intervaloMs?: number}} opcoes
 */
export function ligarEntregas({ db, config, mailer, intervaloMs }) {
  const ms = intervaloMs ?? Math.max(1, config.sealsCheckMinutes) * 60 * 1000;
  const correr = () =>
    entregarVencidas({ db, config, mailer }).catch((erro) => {
      console.error(`Entrega das cartas falhou: ${erro.message}`);
    });
  correr();
  const timer = setInterval(correr, ms);
  timer.unref?.();
  return () => clearInterval(timer);
}

/** Texto para o registo do servidor, sem endereços de email. */
export const resumoDaData = (openDate) => dataPorExtenso(openDate);
