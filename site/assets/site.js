/**
 * Site público do O Livro Vivo — sem dependências.
 * As funções puras (validação, formatação, cliente da API) são exportadas para os testes;
 * a ligação ao DOM só acontece quando existe um `document` com o formulário.
 */

export const ESTADOS = Object.freeze({
  pedido: "Pedido recebido",
  comprovativo_recebido: "Comprovativo recebido — à espera de confirmação",
  pago: "Pagamento confirmado — a preparar credenciais",
  aprovado: "Aprovado — credenciais a caminho",
  entregue: "Concluído — credenciais enviadas por email",
  recusado: "Pedido recusado",
});

export const MAX_COMPROVATIVO = 5 * 1024 * 1024;
export const TIPOS_COMPROVATIVO = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
];

export function estadoLabel(estado) {
  return ESTADOS[estado] || "Pedido recebido";
}

/** Preço em cêntimos → texto pt-PT; 0 ou vazio é «a combinar». */
export function formatPrice(precoCentavos, moeda = "EUR") {
  if (!Number.isInteger(precoCentavos) || precoCentavos <= 0)
    return "Preço a combinar";
  const valor = precoCentavos / 100;
  // O kwanza lê-se com «Kz», e não com o código ISO que a Intl devolve.
  if (String(moeda).toUpperCase() === "AOA") {
    return `${new Intl.NumberFormat("pt-PT", { minimumFractionDigits: 2 }).format(valor)} Kz`;
  }
  try {
    return new Intl.NumberFormat("pt-PT", {
      style: "currency",
      currency: moeda || "EUR",
    }).format(valor);
  } catch {
    return `${valor.toFixed(2)} ${moeda || "EUR"}`;
  }
}

/** «1 livro», «2 livros». */
const plural = (n, um, muitos) => `${n} ${n === 1 ? um : muitos}`;

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / (1024 * 1024);
  return `${mb >= 100 ? Math.round(mb) : mb.toFixed(1)} MB`;
}

/**
 * Valida o formulário e monta o corpo do POST /api/v1/license-requests.
 * Devolve { payload } ou { fields: { campo: mensagem } }.
 */
export function buildRequestPayload(values = {}) {
  const fields = {};
  const nome = String(values.nome || "").trim();
  const email = String(values.email || "")
    .trim()
    .toLowerCase();
  const telefone = String(values.telefone || "").trim();
  const pais = String(values.pais || "").trim();
  const cidade = String(values.cidade || "").trim();
  const packageId = String(values.packageId || "").trim();
  const livroNome = String(values.livroNome || "").trim();
  // Ciclo do pagamento: anual na tabela, mensal com 10% em cima do duodécimo.
  const ciclo = values.ciclo === "mensal" ? "mensal" : "anual";

  if (nome.length < 2) fields.nome = "Escreve o teu nome completo.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email))
    fields.email = "Confirma o email.";
  if (telefone.replace(/\D/g, "").length < 6)
    fields.telefone = "Inclui o indicativo do país.";
  if (pais.length < 2) fields.pais = "Indica o país.";
  if (cidade.length < 2) fields.cidade = "Indica a cidade.";
  if (!packageId) fields.packageId = "Escolhe um pacote.";
  if (!livroNome) fields.livroNome = "Indica o nome do livro.";

  if (Object.keys(fields).length) return { fields };
  return {
    payload: {
      nome,
      email,
      telefone,
      pais,
      cidade,
      packageId,
      ciclo,
      livroNome,
    },
  };
}

/** Confirma tipo e tamanho do comprovativo antes de o enviar. */
export function validateProof(file) {
  if (!file) return { error: "Escolhe um ficheiro." };
  const tipo = file.type || "";
  if (!TIPOS_COMPROVATIVO.includes(tipo)) {
    return { error: "O comprovativo tem de ser PDF, PNG, JPEG ou WebP." };
  }
  if (file.size > MAX_COMPROVATIVO) {
    return {
      error: `O comprovativo pode ter no máximo ${formatBytes(MAX_COMPROVATIVO)}.`,
    };
  }
  if (!file.size) return { error: "O ficheiro está vazio." };
  return { ok: true };
}

const ALFABETO =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function bytesToBase64(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    out += ALFABETO[a >> 2];
    out += ALFABETO[((a & 3) << 4) | ((b ?? 0) >> 4)];
    out += b === undefined ? "=" : ALFABETO[((b & 15) << 2) | ((c ?? 0) >> 6)];
    out += c === undefined ? "=" : ALFABETO[c & 63];
  }
  return out;
}

async function fileToBase64(file) {
  const buffer = await file.arrayBuffer();
  return bytesToBase64(new Uint8Array(buffer));
}

/** Cliente mínimo da camada comercial (§15). */
export function createClient(baseUrl, fetchFn = (...args) => fetch(...args)) {
  const base = String(baseUrl || "").replace(/\/+$/, "");
  const call = async (path, options = {}) => {
    // Sem resposta em 20 s (servidor a acordar, rede fraca) a página explica-se em vez de esperar.
    const controller =
      typeof AbortController === "function" ? new AbortController() : null;
    const timer = controller
      ? setTimeout(() => controller.abort(), 20000)
      : null;
    let response;
    try {
      response = await fetchFn(`${base}/api/v1${path}`, {
        cache: "no-store",
        ...options,
        ...(controller ? { signal: controller.signal } : {}),
        headers: {
          ...(options.body ? { "Content-Type": "application/json" } : {}),
          ...(options.headers || {}),
        },
      });
    } finally {
      if (timer) clearTimeout(timer);
    }
    const text = await response.text();
    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    if (!response.ok) {
      const erro = (body && body.error) || {};
      const error = new Error(
        erro.message || "O servidor recusou o pedido. Tenta outra vez.",
      );
      error.status = response.status;
      error.code = erro.code || "unknown";
      error.fields = (erro.details && erro.details.fields) || {};
      throw error;
    }
    return body;
  };

  return {
    packages: () => call("/public/packages"),
    createRequest: (payload) =>
      call("/license-requests", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    getRequest: (id, token) =>
      call(
        `/license-requests/${encodeURIComponent(id)}?token=${encodeURIComponent(token)}`,
      ),
    receiptUrl: (id, token) =>
      `${base}/api/v1/license-requests/${encodeURIComponent(id)}/recibo?token=${encodeURIComponent(token)}`,
    async uploadProof({ id, token, file }) {
      const data = await fileToBase64(file);
      return call(`/license-requests/${encodeURIComponent(id)}/comprovativo`, {
        method: "POST",
        body: JSON.stringify({
          token,
          mimeType: file.type,
          data,
          filename: file.name || "",
        }),
      });
    },
  };
}

// ---------- DOM ----------

const CHAVE_SESSAO = "livro-vivo:pedido";

function guardarPedido(storage, pedido) {
  try {
    storage.setItem(CHAVE_SESSAO, JSON.stringify(pedido));
  } catch {
    /* janela privada: o pedido vive só nesta página */
  }
}

function lerPedido(storage) {
  try {
    const raw = storage.getItem(CHAVE_SESSAO);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function limparPedido(storage) {
  try {
    storage.removeItem(CHAVE_SESSAO);
  } catch {
    /* nada a fazer */
  }
}

/** Uma linha de "8 GB" / "pesquisas por mês", com o que o pacote não tem a cinzento. */
function linhaLimite(texto, incluido = true) {
  const linha = document.createElement("li");
  linha.className = incluido
    ? "pacote__linha"
    : "pacote__linha pacote__linha--fora";
  linha.textContent = texto;
  return linha;
}

/** O que cada pacote deixa fazer, em palavras — os GB deixam de ser o argumento. */
function listaLimites(pacote) {
  const limites = pacote.limites || {};
  const inclui = pacote.inclui || {};
  const lista = document.createElement("ul");
  lista.className = "pacote__lista";
  const item = (chave, texto, incluido = true) => {
    if (limites[chave] === undefined && incluido) return;
    lista.append(linhaLimite(texto, incluido && limites[chave] !== 0));
  };
  lista.append(
    linhaLimite(`${limites.armazenamentoGb || pacote.gb} GB de sincronização`),
  );
  // O que corre no dispositivo entra em todos os pacotes (§22, §25, §26, §27).
  lista.append(linhaLimite("PDF e ePub do livro, sem limite"));
  lista.append(linhaLimite("Importar livros já escritos, até 50"));
  lista.append(linhaLimite("Vídeos e árvore das pessoas, sem limite"));
  lista.append(
    linhaLimite(
      plural(limites.dispositivos || 1, "dispositivo", "dispositivos"),
    ),
  );
  item(
    "pesquisasVida",
    limites.pesquisasVida
      ? `${plural(limites.pesquisasVida, "pesquisa", "pesquisas")} da Vida Digital por mês`
      : "Sem Vida Digital",
    Boolean(inclui.vidaDigital),
  );
  item(
    "livrosIa",
    limites.livrosIa
      ? `${plural(limites.livrosIa, "livro", "livros")} com IA por mês`
      : "Sem livros com IA",
    Boolean(inclui.livrosIa),
  );
  item(
    "ilustracoes",
    limites.ilustracoes
      ? `${plural(limites.ilustracoes, "ilustração", "ilustrações")} por mês`
      : "Sem ilustrações",
    Boolean(inclui.ilustracao),
  );
  if (limites.vozMinutos)
    lista.append(linhaLimite(`${limites.vozMinutos} minutos de voz por mês`));
  if (limites.conversaMensagens)
    lista.append(
      linhaLimite(`${limites.conversaMensagens} mensagens de acompanhamento`),
    );
  if (limites.linksColaboracao)
    lista.append(
      linhaLimite(
        `${plural(limites.linksColaboracao, "link ativo", "links ativos")} de colaboração`,
      ),
    );
  if (limites.importacoes)
    lista.append(
      linhaLimite(`${limites.importacoes} importações de memórias por mês`),
    );
  if (limites.seguimentos)
    lista.append(
      linhaLimite(
        `${limites.seguimentos} pedidos de perguntas de seguimento por mês`,
      ),
    );
  if (limites.cartasEmail)
    lista.append(
      linhaLimite(
        limites.cartasEmail === 1
          ? "1 carta entregue por email"
          : `${limites.cartasEmail} cartas entregues por email`,
      ),
    );
  return lista;
}

function renderPacotes(container, pacotes, onEscolher) {
  container.replaceChildren();
  if (!pacotes.length) {
    const aviso = document.createElement("p");
    aviso.className = "aviso";
    aviso.textContent =
      "Não há pacotes disponíveis neste momento. Escreve-nos para combinarmos.";
    container.append(aviso);
    return;
  }
  const destaque =
    pacotes.length > 1
      ? pacotes[Math.min(1, pacotes.length - 1)].id
      : pacotes[0].id;
  pacotes.forEach((pacote) => {
    const artigo = document.createElement("article");
    artigo.className = `pacote${pacote.id === destaque ? " pacote--destaque" : ""}`;
    const titulo = document.createElement("h3");
    titulo.textContent = pacote.nome;

    const descricao = document.createElement("p");
    descricao.className = "pacote__descricao";
    descricao.textContent = pacote.descricao || "";

    const preco = document.createElement("p");
    preco.className = "pacote__preco";
    preco.textContent = formatPrice(
      pacote.precoAnualCentavos || pacote.precoCentavos,
      pacote.moeda,
    );
    const porAno = document.createElement("span");
    porAno.textContent = " / ano";
    preco.append(porAno);

    const mensal = document.createElement("p");
    mensal.className = "pacote__mensal";
    const valorMensal = pacote.precoMensalCentavos
      ? formatPrice(pacote.precoMensalCentavos, pacote.moeda)
      : "";
    mensal.textContent = valorMensal ? `ou ${valorMensal} por mês (+10%)` : "";

    const botao = document.createElement("a");
    botao.className = "botao botao--vazio";
    botao.href = "#pedido";
    botao.textContent = "Escolher este pacote";
    botao.addEventListener("click", () => onEscolher(pacote.id));

    artigo.append(
      titulo,
      descricao,
      preco,
      mensal,
      listaLimites(pacote),
      botao,
    );
    container.append(artigo);
  });
}

function preencherSelect(select, pacotes) {
  const atual = select.value;
  [...select.querySelectorAll('option:not([value=""])')].forEach((o) =>
    o.remove(),
  );
  pacotes.forEach((pacote) => {
    const opcao = document.createElement("option");
    opcao.value = pacote.id;
    const anual = formatPrice(
      pacote.precoAnualCentavos || pacote.precoCentavos,
      pacote.moeda,
    );
    opcao.textContent = `${pacote.nome} — ${anual} / ano`;
    select.append(opcao);
  });
  if (atual) select.value = atual;
}

function mostrarErro(node, erro) {
  const campos = erro && erro.fields ? Object.values(erro.fields) : [];
  node.textContent = campos.length ? campos[0] : (erro && erro.message) || "";
}

export function initSite(doc = document, win = window) {
  const form = doc.getElementById("form-pedido");
  if (!form) return;
  const baseUrl = (win.LIVRO_VIVO_API || "").trim();
  const client = createClient(
    baseUrl,
    win.fetch ? win.fetch.bind(win) : undefined,
  );
  const storage = win.sessionStorage;
  const painel = doc.getElementById("pedido-feito");
  const select = doc.getElementById("pacote");
  const erroPedido = doc.getElementById("erro-pedido");
  const containers = {
    pacotes: doc.getElementById("pacotes"),
    referencia: doc.getElementById("pedido-referencia"),
    estado: doc.getElementById("pedido-estado"),
    pagamento: doc.getElementById("dados-pagamento"),
    recibo: doc.getElementById("link-recibo"),
    comprovativo: doc.getElementById("comprovativo"),
    estadoComprovativo: doc.getElementById("comprovativo-estado"),
    erroComprovativo: doc.getElementById("erro-comprovativo"),
    enviar: doc.getElementById("enviar-comprovativo"),
  };

  let pedido = null;

  const pintarPedido = () => {
    if (!pedido) {
      painel.hidden = true;
      form.hidden = false;
      return;
    }
    form.hidden = true;
    painel.hidden = false;
    containers.referencia.textContent = pedido.response.pedido.referencia;
    containers.estado.textContent = estadoLabel(pedido.response.pedido.estado);
    const pagamento = pedido.response.pagamento || {};
    const linhas = [
      ["IBAN", pagamento.iban || "—"],
      ["Entidade", pagamento.entidade || "—"],
      ["Titular", pagamento.titular || "—"],
      ["Referência", pedido.response.pedido.referencia],
      ["Valor", pedido.valor || "a combinar"],
    ];
    containers.pagamento.replaceChildren(
      ...linhas.flatMap(([rotulo, valor]) => {
        const dt = doc.createElement("dt");
        dt.textContent = rotulo;
        const dd = doc.createElement("dd");
        dd.textContent = valor;
        return [dt, dd];
      }),
    );
    if (pagamento.nota) {
      const nota = doc.createElement("p");
      nota.className = "ajuda";
      nota.textContent = pagamento.nota;
      containers.pagamento.append(nota);
    }
    containers.recibo.href = client.receiptUrl(
      pedido.response.pedido.id,
      pedido.token,
    );
    const recebido =
      pedido.response.pedido.comprovativoRecebido || pedido.comprovativoEnviado;
    containers.estadoComprovativo.textContent = recebido
      ? "Comprovativo recebido. Confirmamos o pagamento e enviamos as credenciais por email."
      : "PDF ou imagem até 5 MB.";
    containers.enviar.disabled = Boolean(recebido);
    containers.enviar.setAttribute("aria-disabled", String(Boolean(recebido)));
  };

  // Pacotes: cartões e lista do formulário.
  client
    .packages()
    .then(({ packages }) => {
      renderPacotes(containers.pacotes, packages, (id) => {
        select.value = id;
        select.focus();
      });
      preencherSelect(select, packages);
    })
    .catch(() => {
      containers.pacotes.replaceChildren();
      const aviso = doc.createElement("p");
      aviso.className = "aviso";
      aviso.textContent =
        "Não conseguimos carregar os pacotes agora. Tenta daqui a pouco ou pede a lista por email.";
      containers.pacotes.append(aviso);
    });

  // Pedido guardado nesta janela (recarregar a página não o perde).
  const guardado = lerPedido(storage);
  if (guardado && guardado.response && guardado.token) {
    pedido = guardado;
    painel.hidden = false;
    form.hidden = true;
    pintarPedido();
    client
      .getRequest(guardado.response.pedido.id, guardado.token)
      .then(({ pedido: atual }) => {
        pedido.response.pedido = atual;
        guardarPedido(storage, pedido);
        pintarPedido();
      })
      .catch(() => {});
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    erroPedido.textContent = "";
    const valores = Object.fromEntries(new FormData(form).entries());
    const { payload, fields } = buildRequestPayload(valores);
    if (!payload) {
      erroPedido.textContent = Object.values(fields)[0];
      return;
    }
    const botao = form.querySelector('button[type="submit"]');
    botao.disabled = true;
    try {
      const response = await client.createRequest(payload);
      const opcao = select.selectedOptions[0];
      pedido = {
        token: response.token,
        response,
        valor: opcao ? opcao.textContent.split("·")[1].trim() : "",
        comprovativoEnviado: false,
      };
      guardarPedido(storage, pedido);
      pintarPedido();
      painel.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (erro) {
      mostrarErro(erroPedido, erro);
    } finally {
      botao.disabled = false;
    }
  });

  containers.comprovativo.addEventListener("change", () => {
    const escolhido =
      containers.comprovativo.files && containers.comprovativo.files[0];
    const nome = doc.getElementById("comprovativo-nome");
    if (nome)
      nome.textContent = escolhido
        ? escolhido.name
        : "Nenhum ficheiro escolhido";
  });

  containers.enviar.addEventListener("click", async () => {
    containers.erroComprovativo.textContent = "";
    const file =
      containers.comprovativo.files && containers.comprovativo.files[0];
    const check = validateProof(file);
    if (!check.ok) {
      containers.erroComprovativo.textContent = check.error;
      return;
    }
    containers.enviar.disabled = true;
    try {
      const resposta = await client.uploadProof({
        id: pedido.response.pedido.id,
        token: pedido.token,
        file,
      });
      pedido.response.pedido = resposta.pedido;
      pedido.comprovativoEnviado = true;
      guardarPedido(storage, pedido);
      pintarPedido();
    } catch (erro) {
      containers.erroComprovativo.textContent =
        erro.status === 413
          ? `O ficheiro passa de ${formatBytes(MAX_COMPROVATIVO)}.`
          : erro.message;
      containers.enviar.disabled = false;
    }
  });

  doc.getElementById("novo-pedido").addEventListener("click", () => {
    limparPedido(storage);
    pedido = null;
    form.reset();
    erroPedido.textContent = "";
    containers.erroComprovativo.textContent = "";
    pintarPedido();
    form.scrollIntoView({ behavior: "smooth", block: "start" });
  });
}

if (typeof document !== "undefined" && typeof window !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () =>
      initSite(document, window),
    );
  } else {
    initSite(document, window);
  }
}
