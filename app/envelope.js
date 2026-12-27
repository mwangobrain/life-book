/**
 * Carta pública (§19): quem recebeu o link abre a carta no browser, sem conta e sem instalar nada.
 * A palavra-passe nunca sai daqui — a cifra é aberta neste dispositivo com Web Crypto.
 */
const API =
  new URLSearchParams(location.search).get('api') ||
  (/^(localhost|127\.0\.0\.1)$/.test(location.hostname)
    ? 'http://127.0.0.1:8787'
    : 'https://livro-vivo-api.onrender.com');

const token = new URLSearchParams(location.search).get('t') || '';
const estado = document.getElementById('estado');

const DOMAIN = 'livro-vivo/envelope/v1|';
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

const el = (seletor, attrs = {}, ...filhos) => {
  const [tag, ...classes] = String(seletor).split('.');
  const node = document.createElement(tag);
  if (classes.length) node.className = classes.join(' ');
  Object.entries(attrs).forEach(([chave, valor]) => {
    if (chave.startsWith('on')) node.addEventListener(chave.slice(2), valor);
    else if (valor === true) node.setAttribute(chave, '');
    else if (valor !== false && valor != null) node.setAttribute(chave, valor);
  });
  filhos.flat().forEach((filho) => {
    if (filho == null || filho === false) return;
    node.append(filho.nodeType ? filho : document.createTextNode(String(filho)));
  });
  return node;
};

/** `2027-04-03` → `3 de abril de 2027`, como se diz a data. */
function porExtenso(iso) {
  const partes = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!partes) return String(iso || '');
  const [, ano, mes, dia] = partes;
  return `${Number(dia)} de ${MESES[Number(mes) - 1]} de ${ano}`;
}

const dizer = (titulo, ...texto) =>
  estado.replaceChildren(
    el('h1', {}, titulo),
    ...texto
      .flat()
      .filter(Boolean)
      .map((t) => (t.nodeType ? t : el('p', {}, t))),
  );

async function pedir(caminho, { method = 'GET', body } = {}) {
  const resposta = await fetch(`${API}/api/v1${caminho}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (resposta.status === 204) return null;
  const dados = await resposta.json().catch(() => ({}));
  if (!resposta.ok) {
    const erro = new Error(
      (dados.error && dados.error.message) || 'Não consegui abrir esta carta.',
    );
    erro.status = resposta.status;
    throw erro;
  }
  return dados;
}

const fromBase64 = (texto) => {
  const binario = atob(texto);
  const bytes = new Uint8Array(binario.length);
  for (let i = 0; i < binario.length; i += 1) bytes[i] = binario.charCodeAt(i);
  return bytes;
};

/** Deriva a chave como a aplicação deriva: sal do domínio + sal do envelope. */
async function chaveDa(envelope, palavraPasse) {
  const salt = fromBase64(envelope.salt);
  const prefixo = new TextEncoder().encode(DOMAIN);
  const sal = new Uint8Array(prefixo.length + salt.length);
  sal.set(prefixo);
  sal.set(salt, prefixo.length);
  const base = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(String(palavraPasse).normalize('NFKC')),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: sal, iterations: envelope.iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt'],
  );
}

async function abrirCarta(envelope, palavraPasse, aad) {
  const chave = await chaveDa(envelope, palavraPasse);
  let claro;
  try {
    claro = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: fromBase64(envelope.iv),
        additionalData: new TextEncoder().encode(aad),
      },
      chave,
      fromBase64(envelope.ct),
    );
  } catch {
    throw new Error('Esta palavra-passe não abre a carta.');
  }
  return new TextDecoder().decode(claro);
}

const paragrafos = (texto) =>
  String(texto)
    .split(/\n{2,}/)
    .map((bloco) => bloco.trim())
    .filter(Boolean)
    .map((bloco) => el('p', {}, bloco));

/** A cifra do vídeo, aberta neste browser com a mesma palavra-passe. */
async function abrirVideo(meta, palavraPasse) {
  const dados = await pedir(`/public/seals/${encodeURIComponent(token)}/media`);
  const chave = await chaveDa(dados.envelope, palavraPasse);
  let claro;
  try {
    claro = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: fromBase64(dados.envelope.iv),
        additionalData: new TextEncoder().encode(`${dados.aad}|video`),
      },
      chave,
      fromBase64(dados.envelope.ct),
    );
  } catch {
    throw new Error('Esta palavra-passe não abre o vídeo.');
  }
  return new Blob([claro], { type: dados.mimeType || 'video/webm' });
}

function mostrarCarta(texto, meta, palavraPasse) {
  const folha = el(
    'section.carta-aberta',
    {},
    el('h2', {}, `Para ${meta.recipient}`),
    ...paragrafos(texto),
    el(
      'p.assinatura',
      {},
      `Selada por ${meta.sealedBy || 'quem te escreveu'} a ${porExtenso(meta.sealedAt.slice(0, 10))}.`,
    ),
  );
  const imprimir = el(
    'button.botao.secundario',
    { type: 'button', onclick: () => window.print() },
    'Imprimir',
  );
  const zonaVideo = el('div.zona-video');
  estado.replaceChildren(
    el(
      'h1',
      {},
      meta.comVideo
        ? `Um vídeo de ${meta.sealedBy || 'alguém que te quer bem'}`
        : `Uma carta de ${meta.sealedBy || 'alguém que te quer bem'}`,
    ),
    zonaVideo,
    folha,
    el('div.acoes', {}, imprimir),
  );
  folha.setAttribute('tabindex', '-1');
  folha.focus();
  if (meta.comVideo) {
    abrirVideo(meta, palavraPasse)
      .then((blob) => {
        const video = el('video.video-carta', { controls: true, playsinline: true });
        video.src = URL.createObjectURL(blob);
        zonaVideo.replaceChildren(
          meta.titulo ? el('p.titulo-video', {}, meta.titulo) : null,
          video,
          el(
            'p.dica',
            {},
            'O vídeo foi aberto neste dispositivo. Não é carregado para lado nenhum.',
          ),
        );
      })
      .catch(() => {
        zonaVideo.replaceChildren(
          el(
            'p.aviso',
            {},
            'O vídeo deste envelope não abriu neste browser. Tenta no Chrome ou no Safari atualizados.',
          ),
        );
      });
  }
}

function formularioDaPalavraPasse(meta) {
  const campo = el('input', {
    type: 'password',
    id: 'palavra-passe',
    autocomplete: 'current-password',
    required: true,
    autofocus: true,
  });
  const erro = el('p.erro', { role: 'alert' });
  const entrar = el('button.botao', { type: 'submit' }, 'Abrir a carta');
  const formulario = el(
    'form.formulario',
    {
      onsubmit: async (evento) => {
        evento.preventDefault();
        erro.textContent = '';
        entrar.disabled = true;
        try {
          const texto = await abrirCarta(meta.envelope, campo.value, meta.aad);
          pedir(`/public/seals/${encodeURIComponent(token)}/opened`, { method: 'POST' }).catch(
            () => {},
          );
          mostrarCarta(texto, meta, campo.value);
        } catch (e) {
          erro.textContent =
            e && /não abre (a carta|o vídeo)/.test(e.message || '')
              ? 'Esta palavra-passe não abre o envelope. Verifica o primeiro email que recebeste.'
              : 'Não consegui abrir o envelope neste browser.';
          campo.select();
        } finally {
          entrar.disabled = false;
        }
      },
    },
    el('label', { for: 'palavra-passe' }, 'A palavra-passe que recebeste por email'),
    campo,
    el(
      'p.dica',
      {},
      'É a palavra-passe do primeiro email, quando a carta foi selada. Sem ela, a carta não abre para ninguém.',
    ),
    erro,
    entrar,
  );
  estado.replaceChildren(
    el(
      'h1',
      {},
      `${meta.comVideo ? 'Um vídeo' : 'Uma carta'} para ti, de ${meta.sealedBy || 'alguém que te quer bem'}`,
    ),
    el(
      'p',
      {},
      `Selada a ${porExtenso(String(meta.sealedAt || '').slice(0, 10))}. Abre a partir de ${porExtenso(meta.openDate)}.`,
    ),
    formulario,
  );
}

async function principal() {
  if (!token) {
    dizer('Falta o link', 'Abre o endereço completo que recebeste por email.');
    return;
  }
  let meta;
  try {
    meta = await pedir(`/public/seals/${encodeURIComponent(token)}`);
  } catch (erro) {
    if (erro.status === 410) {
      dizer('Esta carta já não está disponível', 'Quem a escreveu retirou-a.');
      return;
    }
    if (erro.status === 404) {
      dizer('Não encontrei esta carta', 'Confirma o link que recebeste por email.');
      return;
    }
    dizer('Não consegui abrir a carta', 'Verifica a ligação à internet e tenta outra vez.');
    return;
  }

  if (!meta.ready) {
    dizer(
      `Esta carta abre a ${porExtenso(meta.openDate)}`,
      [
        `${meta.sealedBy || 'Alguém'} deixou-te uma carta e escolheu o dia em que ela se abre.`,
        'Nesse dia recebes um email com o link. Guarda a palavra-passe que já te chegou: é ela que abre a carta.',
      ],
      el('p.aviso', {}, 'Não é preciso instalar nada nem criar conta. Guarda este endereço.'),
    );
    return;
  }

  formularioDaPalavraPasse(meta);
}

principal();
