/**
 * Editor público de colaboração (§18): quem recebe o link escreve ou grava uma memória
 * e envia-a, sem conta e sem instalar nada. O texto e a foto ficam no servidor até o
 * autor aprovar ou recusar; o áudio é transcrito e não é guardado.
 */
const API =
  new URLSearchParams(location.search).get('api') ||
  (/^(localhost|127\.0\.0\.1)$/.test(location.hostname)
    ? 'http://127.0.0.1:8787'
    : 'https://livro-vivo-api.onrender.com');

const token = new URLSearchParams(location.search).get('t') || '';
const estado = document.getElementById('estado');

const el = (seletor, attrs = {}, ...filhos) => {
  // 'form.formulario' vira <form class="formulario">, como o h() da aplicação.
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

const dizer = (texto, tipo = '') => {
  estado.className = `estado ${tipo}`.trim();
  estado.replaceChildren(texto);
};

async function pedir(caminho, { method = 'GET', body } = {}) {
  const resposta = await fetch(`${API}/api/v1${caminho}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const dados = await resposta.json().catch(() => ({}));
  if (!resposta.ok) {
    const erro = new Error(
      (dados.error && dados.error.message) || 'Não consegui falar com o servidor.',
    );
    erro.status = resposta.status;
    erro.detalhes = dados.error && dados.error.details ? dados.error.details : {};
    throw erro;
  }
  return dados;
}

/** Lê a imagem, reduz a 1600 px e devolve base64 em JPEG. */
async function imagemParaBase64(ficheiro) {
  const url = URL.createObjectURL(ficheiro);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const escala = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * escala);
    canvas.height = Math.round(img.naturalHeight * escala);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.85).split(',')[1];
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Base64 de uma gravação, sem o prefixo do browser. */
const audioParaBase64 = (blob) =>
  new Promise((resolve, reject) => {
    const leitor = new FileReader();
    leitor.onload = () => resolve(String(leitor.result).split(',')[1]);
    leitor.onerror = () => reject(new Error('Não consegui ler a gravação.'));
    leitor.readAsDataURL(blob);
  });

async function abrir() {
  if (!token) {
    dizer('Este link está incompleto. Pede um novo a quem te convidou.', 'erro');
    return;
  }
  let info;
  try {
    info = await pedir(`/collab/links/${encodeURIComponent(token)}`);
  } catch (erro) {
    dizer(
      erro.status === 410
        ? 'Este link já expirou. Pede um novo a quem te convidou.'
        : 'Não encontrei este convite. Confirma o link ou pede um novo.',
      'erro',
    );
    return;
  }
  mostrarEditor(info);
}

function mostrarEditor(info) {
  const nome = el('input', {
    name: 'autor',
    required: true,
    maxlength: 120,
    placeholder: 'O teu nome',
  });
  const email = el('input', {
    name: 'email',
    type: 'email',
    required: true,
    maxlength: 160,
    placeholder: 'para receberes um obrigado',
  });
  const titulo = el('input', {
    name: 'titulo',
    required: true,
    maxlength: 160,
    placeholder: 'Um nome para esta memória',
  });
  const texto = el('textarea', {
    name: 'memoria',
    rows: 10,
    required: true,
    maxlength: 20000,
    placeholder: 'Conta como te lembras: o que se via, o que se ouvia, quem estava.',
  });
  const foto = el('input', {
    type: 'file',
    accept: 'image/jpeg,image/png,image/webp',
    hidden: true,
  });
  const rotuloFoto = el('span', {}, 'Anexar uma fotografia');
  let ficheiro = null;

  const nota = el('p.dica', {}, '');
  const botaoGravar = el('button.botao.leve', { type: 'button' }, 'Gravar a minha voz');
  let gravador = null;
  let pedacos = [];

  botaoGravar.addEventListener('click', async () => {
    if (gravador && gravador.state === 'recording') {
      gravador.stop();
      return;
    }
    if (!navigator.mediaDevices || typeof MediaRecorder === 'undefined') {
      nota.textContent = 'Este browser não permite gravar. Podes escrever à mão.';
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      pedacos = [];
      const tipo = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find(
        (t) => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t),
      );
      gravador = new MediaRecorder(stream, tipo ? { mimeType: tipo } : {});
      gravador.ondataavailable = (e) => e.data.size && pedacos.push(e.data);
      gravador.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        botaoGravar.textContent = 'Gravar a minha voz';
        const blob = new Blob(pedacos, { type: gravador.mimeType || 'audio/webm' });
        if (!blob.size) {
          nota.textContent = 'A gravação ficou vazia. Tenta outra vez.';
          return;
        }
        nota.textContent = 'A passar a tua voz a texto…';
        try {
          const { texto: transcrito } = await pedir(
            `/collab/links/${encodeURIComponent(token)}/transcribe`,
            { method: 'POST', body: { audio: await audioParaBase64(blob), mimeType: blob.type } },
          );
          texto.value = texto.value.trim() ? `${texto.value.trim()}\n\n${transcrito}` : transcrito;
          nota.textContent = 'Já está escrito. Revê e corrige o que quiseres.';
        } catch {
          nota.textContent = 'Não consegui passar a voz a texto. Podes escrever à mão.';
        }
      };
      gravador.start(1000);
      botaoGravar.textContent = 'Parar a gravação';
      nota.textContent = 'A gravar…';
    } catch {
      nota.textContent = 'O microfone está bloqueado. Autoriza-o ou escreve à mão.';
    }
  });

  rotuloFoto.addEventListener('click', () => foto.click());
  rotuloFoto.className = 'botao leve';
  foto.addEventListener('change', () => {
    ficheiro = foto.files && foto.files[0] ? foto.files[0] : null;
    rotuloFoto.textContent = ficheiro ? ficheiro.name : 'Anexar uma fotografia';
  });

  const formulario = el(
    'form.formulario',
    {
      onsubmit: async (evento) => {
        evento.preventDefault();
        const botao = formulario.querySelector('button[type=submit]');
        botao.disabled = true;
        dizer('A enviar…');
        try {
          let image = null;
          if (ficheiro) {
            if (!/^image\/(jpeg|png|webp)$/.test(ficheiro.type)) {
              throw new Error('Por agora só aceitamos fotografias JPG, PNG ou WebP.');
            }
            image = await imagemParaBase64(ficheiro);
          }
          await pedir(`/collab/links/${encodeURIComponent(token)}/submissions`, {
            method: 'POST',
            body: {
              authorName: nome.value,
              authorEmail: email.value,
              title: titulo.value,
              narrative: texto.value,
              transcribed: false,
              image,
              imageType: image ? 'image/jpeg' : undefined,
              imageName: ficheiro ? ficheiro.name : undefined,
            },
          });
          mostrarEnviado({ info, autor: nome.value.trim(), email: email.value.trim() });
        } catch (erro) {
          dizer(erro.message || 'Não consegui enviar. Tenta outra vez.', 'erro');
          botao.disabled = false;
        }
      },
    },
    el(
      'div.campos',
      {},
      el('label', {}, 'O teu nome', nome),
      el('label', {}, 'O teu email', email),
    ),
    el('label', {}, 'Título da memória', titulo),
    el('label', {}, 'A memória', texto),
    el('div.acoes', {}, botaoGravar, rotuloFoto, foto),
    nota,
    el(
      'p.aviso',
      {},
      `O que escreveres vai directamente para ${info.ownerName} e fica guardado até ser aprovado ou recusado. O áudio não é guardado: só o texto que ele transcreve.`,
    ),
    el('button.botao.principal', { type: 'submit' }, 'Enviar a memória'),
  );

  estado.className = 'estado';
  estado.replaceChildren(
    el('h1', {}, `Uma memória para o livro de ${info.ownerName}`),
    info.question
      ? el('p.pergunta', {}, `«${info.question}»`)
      : el('p.pergunta', {}, 'Uma história que só tu sabes contar.'),
    el(
      'p.intro',
      {},
      'Não precisas de criar conta nem de instalar nada. Escreve, ou grava a tua voz e nós passamos a texto.',
    ),
    formulario,
  );
}

function mostrarEnviado({ info, autor, email }) {
  const nomeConvidador = el('input', {
    name: 'convidador',
    required: true,
    maxlength: 120,
    value: autor,
  });
  const emails = el('textarea', {
    name: 'emails',
    rows: 3,
    required: true,
    placeholder: 'primo@exemplo.ao\nprima@exemplo.ao',
  });
  const mensagem = el('textarea', {
    name: 'mensagem',
    rows: 3,
    maxlength: 500,
    placeholder: 'Uma frase tua, à maneira como falas com eles.',
  });
  const nota = el('p.dica', {}, '');
  const formulario = el(
    'form.formulario',
    {
      onsubmit: async (evento) => {
        evento.preventDefault();
        const botao = formulario.querySelector('button[type=submit]');
        botao.disabled = true;
        try {
          const resposta = await pedir(`/collab/links/${encodeURIComponent(token)}/invites`, {
            method: 'POST',
            body: {
              inviterName: nomeConvidador.value,
              emails: emails.value
                .split(/[\n,;]+/)
                .map((e) => e.trim())
                .filter(Boolean),
              message: mensagem.value,
            },
          });
          nota.textContent = resposta.pending
            ? `Convites guardados (${resposta.pending} ficaram por enviar; o servidor ainda não tem email configurado).`
            : 'Convites enviados. Obrigado por ajudares a lembrar.';
        } catch (erro) {
          nota.textContent = erro.message || 'Não consegui enviar os convites.';
        } finally {
          botao.disabled = false;
        }
      },
    },
    el('label', {}, 'O teu nome', nomeConvidador),
    el('label', {}, 'Emails de quem te lembras', emails),
    el('label', {}, 'Uma mensagem para eles (opcional)', mensagem),
    nota,
    el('button.botao.leve', { type: 'submit' }, 'Convidar estas pessoas'),
  );

  estado.className = 'estado';
  estado.replaceChildren(
    el('h1', {}, 'Obrigado. A tua memória foi enviada.'),
    el(
      'p.intro',
      {},
      `${info.ownerName} vai ler e decidir. Quando a aprovar, recebes um email em ${email} a agradecer.`,
    ),
    el('h2', {}, 'Também conheces alguém com uma boa memória?'),
    el(
      'p.intro',
      {},
      `Lembraste-te de alguém que viveu isto contigo? Convida essa pessoa a partilhar também uma memória com ${info.ownerName}.`,
    ),
    formulario,
  );
}

abrir();
