/** Áudio: gravar com o microfone, guardar no dispositivo e ouvir. */
import { h, live } from '../ui/dom.js';
import { pageHead, honesty, empty } from '../ui/components.js';
import { field, form, button } from '../ui/forms.js';
import { confirmAction } from '../ui/feedback.js';
import { formatDate, formatDuration } from '../core/dates.js';
import { uid } from '../core/text.js';

const TYPES = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'];

function micError(error) {
  if (error.name === 'NotAllowedError') {
    return new Error(
      'O microfone está bloqueado. Autoriza-o nas definições do browser ou do sistema.',
    );
  }
  if (error.name === 'NotFoundError') return new Error('Não encontrei nenhum microfone.');
  return new Error(
    'Não foi possível usar o microfone. Pode estar a ser usado por outra aplicação.',
  );
}

function recorder(ctx) {
  let media = null;
  let stream = null;
  let timer = null;
  let started = 0;
  let take = null;
  let starting = false;
  let left = false;
  const clock = h('p.clock', { role: 'timer', 'aria-label': 'Duração' }, '0:00');
  const status = h('p.hint', { role: 'status' }, 'Pronto a gravar.');
  const review = h('div');

  const release = () => {
    clearInterval(timer);
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
    media = null;
    sync();
  };
  const discard = () => {
    if (take) URL.revokeObjectURL(take.url);
    take = null;
    review.replaceChildren();
    clock.textContent = '0:00';
  };

  const start = button(
    'Gravar',
    async () => {
      if (media || starting) return;
      if (take) {
        const text = 'A gravação que ainda não guardaste perde-se.';
        if (!(await confirmAction('Gravar de novo?', text, 'Gravar de novo'))) return;
      }
      if (!navigator.mediaDevices || typeof MediaRecorder === 'undefined') {
        throw new Error('Este browser não permite gravar áudio.');
      }
      starting = true;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (e) {
        throw micError(e);
      } finally {
        starting = false;
      }
      if (left) {
        release();
        return;
      }
      discard();
      const chunks = [];
      const mimeType = TYPES.find((t) => MediaRecorder.isTypeSupported(t));
      media = new MediaRecorder(stream, mimeType ? { mimeType } : {});
      media.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      media.onstop = (e) => {
        const duration = (Date.now() - started) / 1000;
        const blob = new Blob(chunks, { type: e.target.mimeType });
        release();
        if (left) return;
        if (blob.size) showReview(blob, duration);
        else status.textContent = 'A gravação ficou vazia. Tenta outra vez.';
      };
      started = Date.now();
      media.start(1000);
      timer = setInterval(() => {
        clock.textContent = formatDuration((Date.now() - started) / 1000);
      }, 250);
      status.textContent = 'A gravar…';
      sync();
      stop.focus();
    },
    { kind: 'primary' },
  );
  const stop = button('Parar', () => media && media.stop());
  function sync() {
    start.disabled = Boolean(media);
    stop.disabled = !media;
  }

  function showReview(blob, duration) {
    take = { blob, duration, url: URL.createObjectURL(blob) };
    clock.textContent = formatDuration(duration);
    status.textContent = 'Gravação pronta. Ouve e guarda.';
    review.replaceChildren(
      h('audio', { controls: true, src: take.url }),
      form(
        async (values) => {
          const id = uid('a');
          await ctx.repo.commit({
            put: [
              [
                'audio',
                {
                  id,
                  blobId: id,
                  title: values.title.trim() || 'Gravação sem título',
                  date: new Date().toISOString(),
                  duration,
                  mimeType: blob.type,
                },
              ],
            ],
            putBlobs: [{ id, blob }],
          });
          discard();
          status.textContent = 'Gravação guardada.';
          start.focus();
        },
        { submit: 'Guardar gravação', secondary: [button('Descartar', discard)] },
        field('Título da gravação', { name: 'title', required: true, maxlength: 160 }),
      ),
    );
  }

  sync();
  ctx.onLeave(() => {
    left = true;
    if (media && media.state !== 'inactive') media.stop();
    release();
    discard();
  });
  return h('div.sheet.recorder', {}, clock, h('div.actions', {}, start, stop), status, review);
}

export function render(ctx) {
  const player = h('audio', { controls: true, hidden: true });
  let url = '';
  const unload = () => {
    player.pause();
    player.removeAttribute('src');
    player.hidden = true;
    if (url) URL.revokeObjectURL(url);
    url = '';
  };
  ctx.onLeave(unload);
  const play = async (item) => {
    const blob = await ctx.repo.blob(item.blobId);
    if (!blob) throw new Error('Esta gravação está guardada noutro dispositivo.');
    unload();
    url = URL.createObjectURL(blob);
    player.src = url;
    player.hidden = false;
    player.setAttribute('aria-label', item.title);
    await player.play();
  };
  return h(
    'div',
    {},
    pageHead('Áudio', 'Há histórias que se contam melhor em voz alta.'),
    recorder(ctx),
    h('h2', {}, 'As tuas gravações'),
    player,
    live(ctx, () => {
      const items = ctx.repo.all('audio').sort((a, b) => b.date.localeCompare(a.date));
      if (!items.length) return empty('Ainda não gravaste nada.');
      return h(
        'ul.records',
        {},
        items.map((item) =>
          h(
            'li',
            {},
            h('h3', {}, item.title || 'Gravação sem título'),
            h(
              'p.meta',
              {},
              h('span', {}, formatDuration(item.duration)),
              h('span', {}, formatDate(item.date)),
            ),
            h(
              'div.actions',
              {},
              button('Ouvir', () => play(item), {
                kind: 'small',
                'data-key': item.id,
                'aria-label': `Ouvir ${item.title}`,
              }),
              button(
                'Apagar',
                async () => {
                  const text = 'A gravação é apagada deste dispositivo. Não há como desfazer.';
                  if (!(await confirmAction(`Apagar “${item.title}”?`, text, 'Apagar'))) return;
                  unload();
                  await ctx.repo.commit({
                    remove: [['audio', item.id]],
                    removeBlobs: [item.blobId],
                  });
                },
                { kind: 'small', 'aria-label': `Apagar ${item.title}` },
              ),
            ),
          ),
        ),
      );
    }),
    honesty(
      'As gravações ficam só neste dispositivo e entram na cópia de segurança, mas não na sincronização. Não há transcrição automática.',
    ),
  );
}
