// Colaboração à distância (§18): quem colabora abre um link e escreve, sem conta nem instalação.
// O servidor guarda o texto e a imagem enquanto o autor não decide; a aprovação ou a recusa
// apagam a imagem. O e-mail de agradecimento sai na aprovação.
import { randomToken, randomId, nowIso, addSecondsIso } from '../crypto.js';

/** Valida o token do link: comprimento e alfabeto, antes de tocar na base. */
export const TOKEN_OK = /^[A-Za-z0-9_-]{20,64}$/;

export function novoLink({ userId, ownerName, stage = '', question = '', days }) {
  return {
    id: randomId('cl'),
    user_id: userId,
    token: randomToken(24),
    owner_name: String(ownerName || '').slice(0, 120),
    stage: String(stage || '').slice(0, 40),
    question: String(question || '').slice(0, 300),
    created_at: nowIso(),
    expires_at: addSecondsIso(days * 24 * 60 * 60),
    revoked_at: null,
  };
}

export const linkUrl = (config, token) => `${config.appPublicUrl.replace(/\/$/, '')}/colab.html?t=${token}`;

/** Texto do e-mail que agradece. Simples, humano, sem promessas que não podemos cumprir. */
export function agradecimento({ nome, autor, titulo }) {
  const assunto = `${autor} recebeu a tua memória e agradece`;
  const texto = [
    `Olá ${nome},`,
    '',
    `A memória que partilhaste com ${autor}, «${titulo}», foi lida e aprovada. Vai fazer parte do livro dele.`,
    '',
    'Foi um gesto bonito dares um pedaço da tua vida para a história de outra pessoa. Obrigado por isso.',
    '',
    'Um abraço,',
    'O Livro Vivo',
  ].join('\n');
  return { assunto, texto };
}

/** Texto do convite que um colaborador manda a outra pessoa. */
export function convite({ convidador, autor, link, mensagem }) {
  const assunto = `${convidador} lembrou-se de ti para uma memória`;
  const texto = [
    `Olá,`,
    '',
    `${convidador} está a juntar memórias para ${autor} e lembrou-se de ti.`,
    '',
    mensagem ? `«${mensagem}»` : 'Achas que tens uma memória que valha a pena contar?',
    '',
    'Não precisas de instalar nada: abre este link, escreve (ou grava a tua voz) e é só enviar.',
    '',
    link,
    '',
    'Obrigado por dares um pouco do teu tempo.',
    '',
    'O Livro Vivo',
  ].join('\n');
  return { assunto, texto };
}
