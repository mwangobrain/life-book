/**
 * Voz para texto: gravar no momento ou carregar um áudio, e o servidor devolve o texto.
 *
 * A transcrição passa pelo servidor (contrato §16): o áudio não fica guardado em lado
 * nenhum. Sem conta ligada, sem ligação ou sem a chave do servidor, diz-se o que falta
 * e a escrita à mão continua a funcionar — nunca se inventa texto.
 */
import { h } from './dom.js';
import { ApiError, NetworkError } from '../services/api.js';

const TIPOS = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'];
const LIMITE_BYTES = 12 * 1024 * 1024;
const MAX_SEGUNDOS = 10 * 60;
const PREFIXO_DATA = /^data:[^,]*,/;

/** Tipo de áudio a partir do que o ficheiro diz de si, ou da extensão. */
const POR_EXTENSAO = {
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  webm: 'audio/webm',
  wav: 'audio/wav',
  aac: 'audio/aac',
  flac: 'audio/flac',
  aiff: 'audio/aiff',
};

function micError(error) {
  if (error && error.name === 'NotAllowedError') {
    return new Error(
      'O microfone está bloqueado. Autoriza-o nas definições do browser ou do sistema.',
    );
  }
  if (error && error.name === 'NotFoundError') return new Error('Não encontrei nenhum microfone.');
  return new Error(
    'Não foi possível usar o microfone. Pode estar a ser usado por outra aplicação.',
  );
}

/** O que dizer ao autor conforme o que o servidor respondeu. */
export function explicarErroDeVoz(error) {
  if (error instanceof ApiError) {
    if (error.code === 'transcribe_unavailable') {
      return 'O servidor ainda não tem a transcrição configurada. Podes escrever à mão e ditar mais tarde.';
    }
    if (error.code === 'voice_empty') {
      return 'Não percebi fala nesta gravação. Tenta outra vez, mais perto do microfone.';
    }
    if (error.code === 'payload_too_large') {
      return 'Este áudio é maior do que 12 MB. Manda um trecho mais curto.';
    }
    if (error.code === 'provider_timeout') {
      return 'A transcrição demorou demasiado. Tenta com um trecho mais curto.';
    }
    if (error.code === 'provider_error') {
      return 'Não consegui transcrever este áudio agora. Tenta outra vez daqui a pouco.';
    }
    if (error.code === 'validation_error') {
      return 'Este formato de áudio não é aceite. MP3, M4A, OGG, WAV ou WebM funcionam.';
    }
    if (error.status === 429) {
      return 'Já foram muitas transcrições seguidas. Espera uns minutos e tenta outra vez.';
    }
    if (error.status === 401) {
      return 'A sessão no servidor terminou. Entra outra vez em Os meus dados → Sincronização.';
    }
    return error.message || 'Não foi possível transcrever este áudio.';
  }
  if (error instanceof NetworkError) {
    return 'Não consegui falar com o servidor. Escreve à mão por agora e transcreve quando houver ligação.';
  }
  return (error && error.message) || 'Não foi possível transcrever este áudio.';
}

function lerBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || '').replace(PREFIXO_DATA, ''));
    reader.onerror = () => reject(new Error('Não consegui ler o ficheiro de áudio.'));
    reader.readAsDataURL(blob);
  });
}

const relogio = (segundos) => {
  const s = Math.max(0, Math.floor(segundos));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** Tipo aceite pelo servidor para um ficheiro escolhido à mão. */
export function tipoDeFicheiro(fich) {
  const declarado = String((fich && fich.type) || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (declarado === 'video/mp4') return 'audio/mp4';
  if (declarado.startsWith('audio/')) return declarado;
  const nome = String((fich && fich.name) || '');
  const extensao = nome.includes('.') ? nome.split('.').pop().toLowerCase() : '';
  return POR_EXTENSAO[extensao] || '';
}

/**
 * Linha de voz para um campo de texto.
 * @param {{api?: () => object|null, onText: (texto: string) => void, campo?: string}} options
 *   `api` devolve o cliente do servidor, ou null quando não há conta ligada.
 */
export function voiceInput({ api, onText, campo = 'O que aconteceu' } = {}) {
  let media = null;
  let stream = null;
  let timer = null;
  let started = 0;
  let ocupado = false;
  let left = false;

  const cliente = () => {
    try {
      return (typeof api === 'function' && api()) || null;
    } catch {
      return null;
    }
  };

  const clock = h('span.clock', { 'aria-hidden': 'true' });
  const nota = h(
    'p.hint.voz-nota',
    { role: 'status' },
    `Grava a tua voz ou carrega um áudio: o texto entra em «${campo}», para revires e corrigires.`,
  );

  const ficheiro = h('input', {
    type: 'file',
    accept: 'audio/*,.m4a,.mp3,.ogg,.oga,.wav,.webm,.aac,.flac,.aiff',
    hidden: true,
    onchange: escolher,
  });
  const carregarRotulo = h('span', {}, 'Carregar áudio');
  const carregar = h(
    'label.btn.small.quiet.voz-ficheiro',
    { title: 'Escolher um áudio do dispositivo' },
    carregarRotulo,
    ficheiro,
  );
  const gravar = h('button.btn.small', { type: 'button', onclick: () => alternar() }, 'Gravar voz');
  const raiz = h('div.voz', {}, h('div.voz-linha', {}, gravar, carregar, clock), nota);

  /** Bloqueia os botões enquanto se grava ou transcreve. */
  function sincronizar() {
    gravar.disabled = ocupado;
    ficheiro.disabled = ocupado;
    gravar.textContent = media && !ocupado ? 'Parar' : 'Gravar voz';
    gravar.classList.toggle('danger', Boolean(media) && !ocupado);
  }

  function dizer(texto) {
    nota.textContent = texto;
  }

  function soltarMicrofone() {
    clearInterval(timer);
    timer = null;
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
    media = null;
    sincronizar();
  }

  function alternar() {
    if (ocupado) return;
    if (media) {
      if (media.state !== 'inactive') media.stop();
      return;
    }
    gravarComMicrofone();
  }

  async function transcrever(blob, { gravacao = false, mimeType } = {}) {
    const clienteAtual = cliente();
    if (!clienteAtual) {
      dizer(
        'Para ditar, liga a tua conta ao servidor em Os meus dados → Sincronização. Enquanto isso podes continuar a escrever.',
      );
      return;
    }
    if (!blob || !blob.size) {
      dizer('A gravação ficou vazia. Tenta outra vez.');
      return;
    }
    if (blob.size > LIMITE_BYTES) {
      dizer('Este áudio é maior do que 12 MB. Manda um trecho mais curto.');
      return;
    }
    const tipo = String(mimeType || blob.type || '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    ocupado = true;
    sincronizar();
    dizer(gravacao ? 'A transcrever a gravação…' : 'A transcrever o ficheiro…');
    try {
      const audio = await lerBase64(blob);
      const resposta = await clienteAtual.transcribeAudio({
        audio,
        mimeType: tipo || 'audio/webm',
      });
      if (left) return;
      const texto = String((resposta && resposta.texto) || '').trim();
      if (!texto) {
        dizer('Não percebi fala nesta gravação. Tenta outra vez.');
        return;
      }
      onText(texto);
      dizer(
        resposta.cortado
          ? `O texto entrou em «${campo}», cortado ao limite. Revê-o.`
          : `O texto entrou em «${campo}». Revê-o e corrige o que quiseres.`,
      );
    } catch (error) {
      if (!left) dizer(explicarErroDeVoz(error));
    } finally {
      ocupado = false;
      sincronizar();
    }
  }

  async function gravarComMicrofone() {
    if (!cliente()) {
      dizer(
        'Para ditar, liga a tua conta ao servidor em Os meus dados → Sincronização. Enquanto isso podes continuar a escrever.',
      );
      return;
    }
    if (!navigator.mediaDevices || typeof MediaRecorder === 'undefined') {
      dizer('Este browser não permite gravar áudio. Podes carregar um ficheiro de áudio.');
      return;
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (error) {
      dizer(micError(error).message);
      return;
    }
    if (left) {
      if (stream) stream.getTracks().forEach((t) => t.stop());
      stream = null;
      return;
    }
    const chunks = [];
    const mimeType = TIPOS.find((t) => MediaRecorder.isTypeSupported(t));
    media = new MediaRecorder(stream, mimeType ? { mimeType } : {});
    const tipoFinal = media.mimeType || mimeType || 'audio/webm';
    media.ondataavailable = (evento) => {
      if (evento.data && evento.data.size) chunks.push(evento.data);
    };
    media.onstop = () => {
      const blob = new Blob(chunks, { type: tipoFinal });
      soltarMicrofone();
      clock.textContent = '';
      if (left) return;
      transcrever(blob, { gravacao: true, mimeType: tipoFinal });
    };
    started = Date.now();
    media.start(1000);
    timer = setInterval(() => {
      const segundos = (Date.now() - started) / 1000;
      clock.textContent = relogio(segundos);
      if (segundos >= MAX_SEGUNDOS && media && media.state !== 'inactive') {
        dizer('Chegou aos 10 minutos: a gravação parou e vai ser transcrita.');
        media.stop();
      }
    }, 250);
    clock.textContent = '0:00';
    dizer('A gravar… Toca em Parar quando terminares.');
    sincronizar();
  }

  function escolher(evento) {
    const alvo = evento && evento.target;
    const fich = (alvo && alvo.files && alvo.files[0]) || null;
    if (alvo) alvo.value = '';
    if (!fich) return;
    const tipo = tipoDeFicheiro(fich);
    if (!tipo) {
      dizer('Este formato de áudio não é reconhecido. MP3, M4A, OGG, WAV ou WebM funcionam.');
      return;
    }
    transcrever(fich, { mimeType: tipo });
  }

  function destroy() {
    left = true;
    clearInterval(timer);
    timer = null;
    if (media && media.state !== 'inactive') {
      try {
        media.stop();
      } catch {
        /* o gravador já parou */
      }
    }
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
    media = null;
  }

  sincronizar();
  return { node: raiz, destroy };
}
