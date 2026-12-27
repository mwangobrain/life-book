/**
 * Video-memórias (§26): uma galeria de vídeos organizada como uma biblioteca.
 *
 * O vídeo nunca sai do dispositivo: fica num blob do perfil, com uma capa (o primeiro
 * fotograma) e os metadados. A fala é transcrita no servidor (o áudio em base64, que
 * não fica guardado) e o texto entra como memória ligada ao vídeo.
 *
 * Uma vídeo-memória pode ser selada como uma carta do Ethical Will: o ficheiro é
 * cifrado no dispositivo e o destinatário só o abre na data, com a palavra-passe que
 * recebeu por email. O servidor guarda a cifra, nunca o vídeo em claro.
 */
import { h } from '../ui/dom.js';
import { pageHead, honesty, empty } from '../ui/components.js';
import { field, form, button } from '../ui/forms.js';
import { confirmAction, toast } from '../ui/feedback.js';
import { ApiError, NetworkError } from '../services/api.js';
import { formatDate, formatDuration, today } from '../core/dates.js';
import { createMemory } from '../core/memories.js';
import { STAGES } from '../core/constants.js';
import { sealBytes } from '../core/crypto.js';
import { MIN_ENVELOPE_PASSWORD } from '../core/seals.js';
import { uid } from '../core/text.js';
import { navigate } from '../core/router.js';

/** O que o browser consegue gravar, por ordem de preferência. */
const TIPOS_VIDEO = [
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
  'video/mp4',
];
/** Acima disto a transcrição no servidor não cabe no pedido (contrato §24). */
export const MAX_TRANSCREVER = 12 * 1024 * 1024;
/** Limite do vídeo em si: fica no dispositivo, mas não vale a pena arrastar tudo. */
export const MAX_VIDEO = 300 * 1024 * 1024;
/** Acima disto o vídeo não se sela: o envelope vai por email e a base não é um arquivo. */
export const MAX_SELAR = 10 * 1024 * 1024;

export function explicarErroDeVideo(error) {
  if (error instanceof ApiError) {
    if (error.code === 'transcribe_unavailable') {
      return 'A transcrição não está configurada no servidor. Podes escrever a memória à mão.';
    }
    if (error.code === 'voice_empty') return 'Não percebi fala neste vídeo.';
    if (error.code === 'plan_limit') return error.message || 'Chegaste ao limite do pacote.';
    if (error.code === 'payload_too_large')
      return 'Este ficheiro é grande demais para a transcrição.';
    if (error.code === 'rate_limited' || error.status === 429) {
      return 'Já foram muitos pedidos seguidos. Espera uns minutos.';
    }
    if (error.status === 401) {
      return 'A sessão no servidor terminou. Entra outra vez em Os meus dados.';
    }
    return error.message || 'Não consegui tratar este vídeo.';
  }
  if (error instanceof NetworkError) return 'Não consegui falar com o servidor. Tens ligação?';
  return (error && error.message) || 'Não consegui tratar este vídeo.';
}

/** Segundos de um vídeo, lendo os metadados do ficheiro. */
export function duracaoDoVideo(blob) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const video = document.createElement('video');
    let resolvido = false;
    const fim = (valor) => {
      if (resolvido) return;
      resolvido = true;
      URL.revokeObjectURL(url);
      resolve(valor);
    };
    video.preload = 'metadata';
    video.onloadedmetadata = () => fim(Number.isFinite(video.duration) ? video.duration : 0);
    video.onerror = () => fim(0);
    setTimeout(() => fim(0), 8000);
    video.src = url;
  });
}

/** O primeiro fotograma em JPEG, para a capa da estante. */
export function capaDoVideo(blob, { largura = 640 } = {}) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const video = document.createElement('video');
    let resolvido = false;
    const fim = (valor) => {
      if (resolvido) return;
      resolvido = true;
      URL.revokeObjectURL(url);
      resolve(valor);
    };
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.onloadeddata = () => {
      try {
        video.currentTime = Math.min(1, (video.duration || 2) / 3);
      } catch {
        // alguns formatos não deixam procurar: fica o primeiro fotograma
      }
      setTimeout(() => {
        try {
          const altura = Math.round(
            (largura * (video.videoHeight || 360)) / (video.videoWidth || 640),
          );
          const canvas = document.createElement('canvas');
          canvas.width = largura;
          canvas.height = Math.max(120, altura);
          canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
          canvas.toBlob((b) => fim(b && b.size ? b : null), 'image/jpeg', 0.8);
        } catch {
          fim(null);
        }
      }, 300);
    };
    video.onerror = () => fim(null);
    setTimeout(() => fim(null), 12000);
    video.src = url;
  });
}

const base64DeBlob = (blob) =>
  new Promise((resolve, reject) => {
    const leitor = new FileReader();
    leitor.onload = () => resolve(String(leitor.result || '').replace(/^data:[^,]*,/, ''));
    leitor.onerror = () => reject(new Error('Não consegui ler este ficheiro.'));
    leitor.readAsDataURL(blob);
  });

/**
 * O áudio de um vídeo grande, para transcrever sem mandar o vídeo inteiro.
 * Toca o vídeo em surdina a 4× e grava a sua faixa de som.
 */
export function audioDoVideo(blob) {
  return new Promise((resolve, reject) => {
    if (typeof MediaRecorder === 'undefined') {
      reject(new Error('Este browser não consegue extrair o som do vídeo.'));
      return;
    }
    const url = URL.createObjectURL(blob);
    const video = document.createElement('video');
    const limpar = () => URL.revokeObjectURL(url);
    video.src = url;
    video.muted = true;
    video.playsInline = true;
    video.playbackRate = 4;
    let gravador = null;
    let pedacos = [];
    const desistir = () => {
      if (gravador && gravador.state !== 'inactive') gravador.stop();
      limpar();
      reject(new Error('Não consegui extrair o som deste vídeo. Tenta um ficheiro mais curto.'));
    };
    const tempo = setTimeout(desistir, 120000);
    video.onloadedmetadata = () => {
      try {
        const stream = video.captureStream ? video.captureStream() : video.mozCaptureStream();
        const audio = stream.getAudioTracks();
        if (!audio.length) throw new Error('Este vídeo não tem som.');
        gravador = new MediaRecorder(new MediaStream(audio), { audioBitsPerSecond: 32000 });
        gravador.ondataavailable = (e) => e.data.size && pedacos.push(e.data);
        gravador.onstop = () => {
          clearTimeout(tempo);
          limpar();
          const som = new Blob(pedacos, { type: gravador.mimeType || 'audio/webm' });
          pedacos = [];
          resolve(som);
        };
        gravador.start(1000);
        video.play().catch(desistir);
      } catch (error) {
        clearTimeout(tempo);
        limpar();
        reject(error);
      }
    };
    video.onerror = desistir;
    video.onended = () => gravador && gravador.state !== 'inactive' && gravador.stop();
  });
}

/** Gravação com a câmara: um vídeo para a estante e um áudio pequeno para transcrever. */
function gravador(ctx, aoGuardar) {
  let stream = null;
  let videoRec = null;
  let audioRec = null;
  let inicio = 0;
  let timer = null;
  let left = false;
  let tomada = null;
  const ecra = h('video.preview', {
    muted: true,
    playsinline: true,
    'aria-label': 'Pré-visualização da câmara',
  });
  const relogio = h('p.clock', { role: 'timer', 'aria-label': 'Duração' }, '0:00');
  const estado = h('p.hint', { role: 'status' }, '');
  const revisao = h('div');

  const soltar = () => {
    clearInterval(timer);
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
    videoRec = null;
    audioRec = null;
    ecra.srcObject = null;
    sincronizar();
  };

  const gravar = button(
    'Gravar vídeo',
    async () => {
      if (videoRec) return;
      if (!navigator.mediaDevices || typeof MediaRecorder === 'undefined') {
        throw new Error('Este browser não permite gravar vídeo.');
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 1280 } },
          audio: true,
        });
      } catch (error) {
        throw new Error(
          error && error.name === 'NotAllowedError'
            ? 'A câmara está bloqueada. Autoriza-a nas definições do browser.'
            : 'Não consegui abrir a câmara. Pode estar a ser usada por outra aplicação.',
        );
      }
      if (left) {
        soltar();
        return;
      }
      ecra.srcObject = stream;
      ecra.play().catch(() => {});
      const videoChunks = [];
      const audioChunks = [];
      const tipoVideo = TIPOS_VIDEO.find((t) => MediaRecorder.isTypeSupported(t));
      videoRec = new MediaRecorder(stream, tipoVideo ? { mimeType: tipoVideo } : {});
      videoRec.ondataavailable = (e) => e.data.size && videoChunks.push(e.data);
      videoRec.onstop = (e) => {
        const duracao = (Date.now() - inicio) / 1000;
        const blob = new Blob(videoChunks, { type: e.target.mimeType || 'video/webm' });
        soltar();
        if (left) return;
        if (blob.size) mostrarRevisao(blob, duracao);
        else estado.textContent = 'A gravação ficou vazia. Tenta outra vez.';
      };
      // O som à parte, mais leve, é o que vai para a transcrição.
      try {
        const audio = new MediaStream(stream.getAudioTracks());
        audioRec = new MediaRecorder(audio, { audioBitsPerSecond: 32000 });
        audioRec.ondataavailable = (e) => e.data.size && audioChunks.push(e.data);
        audioRec.start(1000);
        tomada = audioChunks;
      } catch {
        audioRec = null;
      }
      inicio = Date.now();
      videoRec.start(1000);
      timer = setInterval(() => {
        relogio.textContent = formatDuration((Date.now() - inicio) / 1000);
      }, 250);
      estado.textContent = 'A gravar… carrega em Parar quando terminares.';
      sincronizar();
      parar.focus();
    },
    { kind: 'primary' },
  );
  const parar = button('Parar', () => {
    if (videoRec && videoRec.state !== 'inactive') videoRec.stop();
    if (audioRec && audioRec.state !== 'inactive') audioRec.stop();
  });

  function sincronizar() {
    gravar.disabled = Boolean(videoRec);
    parar.disabled = !videoRec;
  }

  function mostrarRevisao(blob, duracao) {
    relogio.textContent = formatDuration(duracao);
    estado.textContent = 'Vídeo pronto. Vê e guarda.';
    const url = URL.createObjectURL(blob);
    const som = audioRec ? new Blob(tomada || [], { type: 'audio/webm' }) : null;
    revisao.replaceChildren(
      h('video.preview', { controls: true, src: url, playsinline: true }),
      form(
        async (values) => {
          URL.revokeObjectURL(url);
          await aoGuardar({ blob, duracao, titulo: values.titulo.trim(), som });
          revisao.replaceChildren();
          estado.textContent = 'Vídeo guardado na estante.';
          relogio.textContent = '0:00';
        },
        {
          submit: 'Guardar na estante',
          secondary: [
            button('Descartar', () => {
              URL.revokeObjectURL(url);
              revisao.replaceChildren();
              estado.textContent = '';
              relogio.textContent = '0:00';
            }),
          ],
        },
        field('Título do vídeo', {
          name: 'titulo',
          required: true,
          maxlength: 120,
          value: `Vídeo de ${new Date().toLocaleDateString('pt-PT')}`,
        }),
      ),
    );
  }

  sincronizar();
  ctx.onLeave(() => {
    left = true;
    if (videoRec && videoRec.state !== 'inactive') videoRec.stop();
    if (audioRec && audioRec.state !== 'inactive') audioRec.stop();
    if (stream) stream.getTracks().forEach((t) => t.stop());
    clearInterval(timer);
  });
  return h(
    'div.sheet.gravador-video',
    {},
    ecra,
    h('div.actions', {}, gravar, parar),
    relogio,
    estado,
    revisao,
  );
}

export function render(ctx) {
  const api = () => (ctx.sync ? ctx.sync.api() : null);
  const player = h('video.player', { controls: true, playsinline: true, hidden: true });
  let urlAtual = '';
  const fecharPlayer = () => {
    player.pause();
    player.removeAttribute('src');
    player.hidden = true;
    if (urlAtual) URL.revokeObjectURL(urlAtual);
    urlAtual = '';
  };
  ctx.onLeave(fecharPlayer);

  /** Guarda o vídeo, a capa e os metadados; a transcrição fica para o passo seguinte. */
  async function guardar({ blob, duracao, titulo, som }) {
    if (blob.size > MAX_VIDEO) {
      throw new Error('Este vídeo é maior do que 300 MB. Corta-o antes de o trazer.');
    }
    const id = uid('v');
    const capa = await capaDoVideo(blob);
    const posterId = capa ? `${id}-capa` : '';
    const agora = new Date().toISOString();
    await ctx.repo.commit({
      put: [
        [
          'videos',
          {
            id,
            blobId: id,
            posterId,
            titulo: titulo || 'Vídeo sem título',
            data: agora,
            criadoEm: agora,
            duracao: Math.round(duracao || (await duracaoDoVideo(blob))),
            mimeType: blob.type || 'video/webm',
            transcricao: '',
            memoriaId: '',
            selado: false,
          },
        ],
      ],
      putBlobs: capa
        ? [
            { id: posterId, blob: capa },
            { id, blob },
          ]
        : [{ id, blob }],
    });
    toast('Vídeo guardado na estante.');
    if (som) {
      // A gravação já traz o som à parte: transcreve-se sem esperar por um clique.
      const video = ctx.repo.get('videos', id);
      if (video) {
        try {
          await transcrever(video, som);
        } catch (error) {
          toast(
            `Vídeo guardado, mas a transcrição ficou por fazer: ${explicarErroDeVideo(error)}`,
            'error',
          );
        }
      }
    }
  }

  /** Manda o som ao servidor e guarda o texto no vídeo. */
  async function transcrever(video, somDado = null) {
    const cliente = api();
    if (!cliente) throw new Error('Liga a conta em Os meus dados para transcrever a fala.');
    const blob = await ctx.repo.blob(video.blobId);
    if (!blob) throw new Error('Este vídeo está guardado noutro dispositivo.');
    let som = somDado;
    if (!som) {
      som = blob.size <= MAX_TRANSCREVER ? blob : await audioDoVideo(blob);
    }
    if (som.size > MAX_TRANSCREVER) {
      throw new Error('O som deste vídeo é grande demais para a transcrição.');
    }
    const { texto } = await cliente.importTranscribe({
      base64: await base64DeBlob(som),
      mimeType: som.type || 'audio/webm',
      nome: video.titulo,
    });
    await ctx.repo.commit({
      put: [['videos', { ...video, transcricao: texto, updatedAt: new Date().toISOString() }]],
    });
    return texto;
  }

  /** A transcrição entra como memória do livro, ligada ao vídeo. */
  async function criarMemoria(video) {
    if (!video.transcricao) throw new Error('Transcreve a fala primeiro.');
    const memoria = createMemory({
      stage: STAGES[0].id,
      title: video.titulo,
      narrative: video.transcricao,
      source: 'video',
      videoId: video.id,
    });
    await ctx.repo.commit({
      put: [
        ['memories', memoria],
        ['videos', { ...video, memoriaId: memoria.id, updatedAt: new Date().toISOString() }],
      ],
    });
    toast('A memória foi criada com a transcrição. Revê-a em Perguntas.');
    return memoria;
  }

  /** O vídeo selado: cifra no dispositivo e entrega por email na data (contrato §26.4). */
  async function selar(video) {
    const cliente = api();
    if (!cliente) throw new Error('Liga a conta em Os meus dados para entregar o vídeo por email.');
    const blob = await ctx.repo.blob(video.blobId);
    if (!blob) throw new Error('Este vídeo está guardado noutro dispositivo.');
    if (blob.size > MAX_SELAR) {
      throw new Error(
        'Um vídeo selado pode ter até 10 MB: o envelope viaja por email e a base guarda a cifra. Corta o vídeo ou grava um mais curto.',
      );
    }
    return blob;
  }

  function cartao(video) {
    const capa = video.posterId
      ? h('span.capa-video__imagem', { 'data-poster': video.posterId })
      : null;
    return h(
      'li.estante-video',
      {},
      h(
        'button.capa-video',
        {
          type: 'button',
          'aria-label': `Abrir o vídeo “${video.titulo}”`,
          onclick: () => {
            telaAberta = video.id;
            pintar();
          },
        },
        capa,
        h('span.capa-video__titulo', {}, video.titulo),
        h(
          'span.capa-video__pe',
          {},
          h('span', {}, formatDuration(video.duracao)),
          h('span', {}, video.memoriaId ? 'com memória' : 'sem memória'),
        ),
        video.selado && h('span.selo', {}, 'selado'),
      ),
      h('span.estante-video__tabua', { 'aria-hidden': 'true' }),
    );
  }

  function detalhe(video) {
    const acoes = h('div.actions');
    const bloco = h('div', {});
    const ver = button(
      'Ver o vídeo',
      async () => {
        const blob = await ctx.repo.blob(video.blobId);
        if (!blob)
          throw new Error(
            'Este vídeo está guardado noutro dispositivo. Abre a cópia de segurança aqui.',
          );
        fecharPlayer();
        urlAtual = URL.createObjectURL(blob);
        player.src = urlAtual;
        player.hidden = false;
        player.play().catch(() => {});
      },
      { kind: 'primary' },
    );
    const transcreverBtn = button(
      video.transcricao ? 'Transcrever outra vez' : 'Transcrever a fala',
      async () => {
        try {
          await transcrever(video);
          toast('Transcrição pronta.');
        } catch (error) {
          toast(explicarErroDeVideo(error), 'error');
        }
      },
    );
    const memoriaBtn = video.transcricao
      ? button(
          video.memoriaId ? 'Ver a memória' : 'Criar a memória',
          async () => {
            try {
              if (video.memoriaId) {
                navigate('pergunta', { editar: video.memoriaId });
                return;
              }
              await criarMemoria(video);
            } catch (error) {
              toast(explicarErroDeVideo(error), 'error');
            }
          },
          { kind: video.memoriaId ? 'quiet' : 'primary' },
        )
      : null;
    acoes.append(ver, transcreverBtn, memoriaBtn || h('span'));

    const formularioSelo = form(
      async (values) => {
        if (values.password !== values.password2) {
          throw new Error('As duas palavras-passe não são iguais.');
        }
        const blob = await selar(video);
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const cabeca = {
          kind: 'ethical-will',
          recipient: values.recipient.trim(),
          openDate: values.openDate,
          sealedAt: new Date().toISOString(),
          sealedBy: ctx.repo.profile().fullName,
        };
        // O que está à vista fica preso à cifra — o servidor recalcula o mesmo texto.
        const binding = JSON.stringify([
          'livro-vivo/seal/1',
          cabeca.kind,
          cabeca.recipient,
          cabeca.openDate,
          cabeca.sealedAt,
          cabeca.sealedBy,
        ]);
        const texto = await sealBytes(
          new TextEncoder().encode(
            `Este envelope tem um vídeo: «${video.titulo}». Abre-o com a palavra-passe que recebeste.`,
          ),
          values.password,
          binding,
        );
        const envelope = await sealBytes(bytes, values.password, `${binding}|video`);
        const entrega = await api().sealCreate({
          ...cabeca,
          recipientEmail: values.email.trim(),
          envelope: texto,
          media: { mimeType: blob.type || 'video/webm', envelope },
          password: values.password,
          titulo: video.titulo,
        });
        await ctx.repo.commit({
          put: [['videos', { ...video, selado: true, updatedAt: new Date().toISOString() }]],
        });
        toast(
          entrega.entrega && entrega.entrega.welcome === 'enviado'
            ? `Vídeo selado e enviado para ${values.email}. Abre a ${formatDate(values.openDate)}.`
            : 'Vídeo selado. O email ficou por enviar: tenta «Entregar agora» em Ethical Will.',
        );
      },
      { class: 'sheet', submit: 'Selar e entregar o vídeo' },
      field('Para quem', { name: 'recipient', required: true, maxlength: 120 }),
      field('Email de quem recebe', { name: 'email', type: 'email', required: true }),
      field('Abre a partir de', {
        name: 'openDate',
        type: 'date',
        required: true,
        min: today(),
        hint: 'É neste dia que o email com o link segue.',
      }),
      field('Palavra-passe do envelope', {
        name: 'password',
        type: 'password',
        required: true,
        minlength: MIN_ENVELOPE_PASSWORD,
        autocomplete: 'new-password',
        hint: 'Vai no email para quem recebe. Sem ela, o vídeo não abre para ninguém.',
      }),
      field('Repete a palavra-passe', {
        name: 'password2',
        type: 'password',
        required: true,
        minlength: MIN_ENVELOPE_PASSWORD,
        autocomplete: 'new-password',
      }),
      h(
        'p.hint',
        {},
        `O vídeo é cifrado neste dispositivo antes de sair. Até ${Math.round(MAX_SELAR / (1024 * 1024))} MB; acima disso, corta-o ou grava outro.`,
      ),
    );

    bloco.replaceChildren(
      h('h2', {}, video.titulo),
      h(
        'p.meta',
        {},
        h('span', {}, formatDuration(video.duracao)),
        h('span', {}, formatDate(video.data)),
        video.selado && h('span.badge', {}, 'selado'),
      ),
      acoes,
      video.transcricao
        ? h(
            'section',
            {},
            h('h3', {}, 'A fala, em texto'),
            ...video.transcricao
              .split(/\n{2,}/)
              .filter(Boolean)
              .map((p) => h('p', {}, p)),
          )
        : h(
            'p.hint',
            {},
            'Ainda não há transcrição. Transcreve a fala para entrarem as palavras no livro.',
          ),
      h('h3', {}, 'Selar este vídeo'),
      h(
        'p.hint',
        {},
        'Um envelope selado: o vídeo só abre na data que escolheres, com a palavra-passe enviada a quem o recebe.',
      ),
      formularioSelo,
      button(
        'Voltar à estante',
        () => {
          telaAberta = '';
          pintar();
        },
        { kind: 'quiet' },
      ),
      button(
        'Apagar vídeo',
        async () => {
          if (
            !(await confirmAction(
              `Apagar “${video.titulo}”?`,
              'O vídeo desaparece deste dispositivo.',
              'Apagar',
            ))
          )
            return;
          fecharPlayer();
          await ctx.repo.commit({
            remove: [['videos', video.id]],
            removeBlobs: [video.blobId, video.posterId].filter(Boolean),
          });
          telaAberta = '';
          pintar();
        },
        { kind: 'danger' },
      ),
    );
    return bloco;
  }

  let telaAberta = '';
  const area = h('div');
  const pintar = () => {
    if (telaAberta) {
      const video = ctx.repo.get('videos', telaAberta);
      area.replaceChildren(video ? detalhe(video) : empty('Este vídeo já não existe.'));
      return;
    }
    const videos = ctx.repo
      .all('videos')
      .sort((a, b) => String(b.data).localeCompare(String(a.data)));
    area.replaceChildren(
      videos.length
        ? h('div.estante.estante--videos', {}, h('ul.estante__prateleira', {}, videos.map(cartao)))
        : empty('Ainda não há vídeos. Grava o primeiro com a câmara ou traz um ficheiro.'),
    );
    // As capas vêm de blobs: preenche-se o fundo de cada cartão depois de pintar.
    [...area.querySelectorAll('[data-poster]')].forEach(async (no) => {
      const blob = await ctx.repo.blob(no.dataset.poster);
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      no.style.backgroundImage = `url(${url})`;
      no.dataset.url = url;
    });
  };
  ctx.onLeave(() => {
    if (typeof ctx.onLeave === 'function') {
      [...document.querySelectorAll('[data-url]')].forEach((no) =>
        URL.revokeObjectURL(no.dataset.url),
      );
    }
  });
  const assinar = ctx.repo.subscribe(pintar);
  ctx.onLeave(assinar);
  pintar();

  const escolher = field('Trazer vídeos', {
    type: 'file',
    accept: 'video/*',
    multiple: true,
    hint: 'Do telemóvel ou do computador. O vídeo fica neste dispositivo; a fala é que vai ao servidor para ser transcrita.',
    onchange: async (evento) => {
      const ficheiros = [...(evento.target.files || [])];
      evento.target.value = '';
      for (const ficheiro of ficheiros) {
        try {
          const duracao = await duracaoDoVideo(ficheiro);
          await guardar({
            blob: ficheiro,
            duracao,
            titulo: String(ficheiro.name || '').replace(/\.[a-z0-9]+$/i, '') || 'Vídeo',
          });
        } catch (error) {
          toast(explicarErroDeVideo(error), 'error');
        }
      }
    },
  });

  return h(
    'div',
    {},
    pageHead(
      'Vídeos',
      'A vida em imagem e voz: uma estante de vídeos, com as palavras transcritas para o livro.',
    ),
    area,
    player,
    h('section.sheet', {}, h('h2', {}, 'Gravar ou trazer'), gravador(ctx, guardar), escolher),
    honesty(
      'Os vídeos ficam neste dispositivo — como as fotografias — e só a fala vai ao servidor, para ser transcrita. Nada do que é transcrito fica guardado no servidor. Um vídeo selado sai cifrado: o servidor guarda a cifra e nunca o vê.',
    ),
  );
}
