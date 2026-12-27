/**
 * Importar memórias (§24): quem já tem a vida contada num caderno, num documento ou
 * em gravações não a escreve outra vez. O ficheiro é lido (texto, PDF, DOCX, áudio ou
 * vídeo), o texto é dividido em memórias e cada uma fica **em rascunho** até o autor
 * a rever e a guardar. Nada entra no livro, na linha do tempo ou na busca enquanto for
 * rascunho — e o servidor não guarda o que leu.
 */
import { h, live } from '../ui/dom.js';
import { pageHead, honesty, empty } from '../ui/components.js';
import { field, form, button } from '../ui/forms.js';
import { confirmAction, toast } from '../ui/feedback.js';
import { ApiError, NetworkError } from '../services/api.js';
import { STAGES, EMOTIONS, stageById } from '../core/constants.js';
import { createMemory } from '../core/memories.js';
import { uid, plural } from '../core/text.js';

/** O que o servidor aceita ler diretamente. */
const DOCUMENTOS = '.pdf,.docx,.txt,.md,text/plain,text/markdown,application/pdf';
const MEDIA = 'audio/*,video/mp4,video/webm,video/quicktime';
/** Cada pedido de divisão leva até 12 000 caracteres (contrato §24). */
export const PEDACO = 9000;

const MIN_TEXTO = 200;

/** Erro já explicado, para o aviso certo. */
export function explicarErroDeImportacao(error) {
  if (error instanceof ApiError) {
    if (error.code === 'import_unavailable' || error.code === 'transcribe_unavailable') {
      return 'A importação ainda não está configurada no servidor. Podes escrever as memórias à mão.';
    }
    if (error.code === 'plan_limit') return error.message || 'Chegaste ao limite do teu pacote.';
    if (error.code === 'voice_empty') return 'Não percebi fala nesta gravação.';
    if (error.code === 'payload_too_large') {
      return 'Este ficheiro passa de 12 MB. Divide-o em partes e importa uma de cada vez.';
    }
    if (error.code === 'validation_error') {
      if (error.details && error.details.fields && error.details.fields.texto) {
        return 'Este texto é curto para dividir em memórias — escreve-o diretamente em Perguntas.';
      }
      if (error.details && error.details.fields && error.details.fields.ficheiro) {
        return error.details.fields.ficheiro;
      }
      return error.message || 'Não consegui usar este conteúdo.';
    }
    if (error.code === 'provider_timeout')
      return 'A leitura demorou demasiado. Tenta com menos texto.';
    if (error.code === 'provider_error') {
      return error.message || 'Não consegui tratar este conteúdo agora.';
    }
    if (error.status === 429) return 'Já foram muitos pedidos seguidos. Espera uns minutos.';
    if (error.status === 401) {
      return 'A sessão no servidor terminou. Entra outra vez em Os meus dados → Sincronização.';
    }
    return error.message || 'Não consegui importar este conteúdo.';
  }
  if (error instanceof NetworkError) return 'Não consegui falar com o servidor. Tens ligação?';
  return (error && error.message) || 'Não consegui importar este conteúdo.';
}

/** Parte o texto em pedaços que acabam numa mudança de parágrafo sempre que possível. */
export function pedacosDeTexto(texto, limite = PEDACO) {
  const limpo = String(texto || '').trim();
  if (!limpo) return [];
  if (limpo.length <= limite) return [limpo];
  const paragrafos = limpo.split(/\n{2,}/);
  const pedacos = [];
  let atual = '';
  for (const paragrafo of paragrafos) {
    if (paragrafo.length > limite) {
      if (atual) {
        pedacos.push(atual);
        atual = '';
      }
      for (let i = 0; i < paragrafo.length; i += limite) {
        pedacos.push(paragrafo.slice(i, i + limite));
      }
      continue;
    }
    const tentativa = atual ? `${atual}\n\n${paragrafo}` : paragrafo;
    if (tentativa.length > limite) {
      pedacos.push(atual);
      atual = paragrafo;
    } else {
      atual = tentativa;
    }
  }
  if (atual) pedacos.push(atual);
  return pedacos;
}

/** As memórias propostas passam a rascunhos guardados no perfil. */
export function rascunhosDePropostas(propostas, { origem = '', agora = new Date() } = {}) {
  const iso = agora.toISOString();
  return (propostas || []).map((item) => ({
    id: uid('rasc'),
    updatedAt: iso,
    criadoEm: iso,
    origem: String(origem || '').slice(0, 160),
    titulo: String(item.titulo || 'Memória').slice(0, 120),
    etapa: stageById(item.etapa) ? item.etapa : 'adulto',
    narrativa: String(item.narrativa || ''),
    pessoas: String(item.pessoas || ''),
    lugar: String(item.lugar || ''),
    bens: String(item.bens || ''),
    emocoes: Array.isArray(item.emocoes)
      ? item.emocoes.filter((e) => EMOTIONS.some((x) => x.id === e))
      : [],
    quando: item.ano ? `${item.ano}-${item.mes || '01'}-${item.dia || '01'}` : '',
    precisao: item.ano ? (item.dia ? 'dia' : item.mes ? 'mes' : 'ano') : 'dia',
    nota: String(item.nota || '').slice(0, 240),
  }));
}

/** Data legível de um rascunho: o que se sabe, sem inventar o resto. */
export function quandoDoRascunho(rascunho) {
  if (!rascunho.quando) return 'sem data';
  const [ano, mes, dia] = rascunho.quando.split('-');
  if (rascunho.precisao === 'ano') return ano;
  if (rascunho.precisao === 'mes') return `${mes}/${ano}`;
  return `${dia}/${mes}/${ano}`;
}

export function render(ctx) {
  const api = () => (ctx.sync ? ctx.sync.api() : null);
  const guardarRascunhos = (novos) => ctx.repo.commit({ put: novos.map((r) => ['rascunhos', r]) });
  const apagarRascunho = (id) => ctx.repo.commit({ remove: [['rascunhos', id]] });

  // ————— 1. Ler o conteúdo —————
  const fontes = [];
  const listaFontes = h('ul.lista-fontes');
  const estadoLeitura = h('p.hint', { 'aria-live': 'polite' });
  const textoReunido = h('textarea', {
    name: 'texto',
    rows: 12,
    'aria-label': 'Texto reunido para dividir em memórias',
    placeholder: 'O texto dos ficheiros aparece aqui. Podes corrigir e cortar antes de dividir.',
  });

  const pintarFontes = () => {
    listaFontes.replaceChildren(
      ...fontes.map((fonte, i) =>
        h(
          'li',
          {},
          h('strong', {}, fonte.nome || `Fonte ${i + 1}`),
          h('span.meta', {}, ` — ${fonte.estado}`),
        ),
      ),
    );
  };

  const juntarTexto = () => {
    textoReunido.value = fontes
      .map((f) => (f.texto || '').trim())
      .filter(Boolean)
      .join('\n\n');
  };

  const lerFicheiro = async (ficheiro, indice) => {
    const cliente = api();
    const fonte = fontes[indice];
    fonte.estado = 'a ler…';
    pintarFontes();
    try {
      const tipo = String(ficheiro.type || '').toLowerCase();
      const nome = ficheiro.name || '';
      const ehTexto = tipo.startsWith('text/') || /\.(txt|md)$/i.test(nome);
      if (ehTexto) {
        fonte.texto = await ficheiro.text();
        fonte.estado = 'lido';
      } else if (tipo.startsWith('audio/') || tipo.startsWith('video/')) {
        if (!cliente) throw new Error('Liga a conta em Os meus dados para transcrever gravações.');
        if (ficheiro.size > 12 * 1024 * 1024) {
          throw new Error('Este áudio ou vídeo passa de 12 MB. Corta-o em trechos.');
        }
        fonte.estado = 'a transcrever…';
        pintarFontes();
        const { texto } = await cliente.importTranscribe({
          base64: await base64DeFicheiro(ficheiro),
          mimeType: tipo || 'audio/mpeg',
          nome,
        });
        fonte.texto = texto;
        fonte.estado = 'transcrito';
      } else {
        if (!cliente) throw new Error('Liga a conta em Os meus dados para ler PDF ou DOCX.');
        fonte.estado = 'a ler no servidor…';
        pintarFontes();
        const { texto } = await cliente.importExtract({
          base64: await base64DeFicheiro(ficheiro),
          mimeType: tipo || '',
          nome,
        });
        fonte.texto = texto;
        fonte.estado = 'lido';
      }
      if (!String(fonte.texto || '').trim())
        throw new Error('Este ficheiro não tem texto que se leia.');
    } catch (error) {
      fonte.estado = 'falhou';
      toast(explicarErroDeImportacao(error), 'error');
    }
    pintarFontes();
    juntarTexto();
  };

  const escolher = field('Ficheiros', {
    type: 'file',
    accept: `${DOCUMENTOS},${MEDIA}`,
    multiple: true,
    hint: 'Até 12 MB por ficheiro. Texto, PDF, DOCX, áudio ou vídeo — o áudio e o vídeo são transcritos.',
    onchange: async (evento) => {
      const ficheiros = [...(evento.target.files || [])];
      evento.target.value = '';
      if (!ficheiros.length) return;
      for (const ficheiro of ficheiros) {
        fontes.push({ nome: ficheiro.name, estado: 'na fila', texto: '' });
      }
      pintarFontes();
      const inicio = fontes.length - ficheiros.length;
      for (let i = 0; i < ficheiros.length; i += 1) {
        await lerFicheiro(ficheiros[i], inicio + i);
      }
      estadoLeitura.textContent = fontes.some((f) => f.texto)
        ? 'Revê o texto e divide-o em memórias.'
        : '';
    },
  });

  // ————— 2. Dividir em memórias —————
  const estadoDivisao = h('p.hint', { 'aria-live': 'polite' });
  const dividir = button(
    'Dividir em memórias',
    async () => {
      const cliente = api();
      const texto = textoReunido.value.trim();
      if (!cliente) {
        toast(
          'Liga a conta em Os meus dados — a divisão em memórias é feita no servidor.',
          'error',
        );
        return;
      }
      if (texto.length < MIN_TEXTO) {
        toast(
          'Este texto é curto para dividir — escreve-o diretamente em Perguntas quando for uma só memória.',
          'error',
        );
        return;
      }
      const pedacos = pedacosDeTexto(texto);
      dividir.disabled = true;
      let criados = 0;
      try {
        for (let i = 0; i < pedacos.length; i += 1) {
          estadoDivisao.textContent =
            pedacos.length > 1
              ? `A dividir o texto — parte ${i + 1} de ${pedacos.length}…`
              : 'A dividir o texto em memórias…';
          const { memorias } = await cliente.importStructure({
            texto: pedacos[i],
            origem: fontes
              .map((f) => f.nome)
              .filter(Boolean)
              .join(', ')
              .slice(0, 160),
          });
          const rascunhos = rascunhosDePropostas(memorias, {
            origem: fontes
              .map((f) => f.nome)
              .filter(Boolean)
              .join(', '),
          });
          await guardarRascunhos(rascunhos);
          criados += rascunhos.length;
        }
        estadoDivisao.textContent = criados
          ? `${plural(criados, 'memória em rascunho', 'memórias em rascunho')} — revê cada uma abaixo.`
          : '';
        if (criados) {
          textoReunido.value = '';
          fontes.length = 0;
          pintarFontes();
        }
        toast(
          criados
            ? `${plural(criados, 'memória pronta', 'memórias prontas')} para revisão.`
            : 'Não encontrei memórias neste texto.',
          criados ? undefined : 'error',
        );
      } catch (error) {
        toast(explicarErroDeImportacao(error), 'error');
        estadoDivisao.textContent = criados
          ? `Guardei ${criados} antes de parar. Revê-as abaixo.`
          : '';
      } finally {
        dividir.disabled = false;
        listaRascunhos?.refresh?.();
      }
    },
    { kind: 'primary' },
  );

  // ————— 3. Revisão de cada rascunho —————
  /** Um rascunho revisto pelo autor passa a memória do livro. */
  function guardarComoMemoria(rascunho, valores) {
    const memoria = createMemory({
      stage: valores.etapa,
      title: valores.titulo,
      narrative: valores.narrativa,
      people: valores.pessoas,
      place: valores.lugar,
      bens: valores.bens,
      emotions: valores.emocoes,
      happenedAt: valores.quando || undefined,
      happenedPrecision: rascunho.precisao,
      happenedEstimated: rascunho.precisao !== 'dia',
      source: 'importacao',
    });
    ctx.repo.commit({
      put: [['memories', memoria]],
      remove: [['rascunhos', rascunho.id]],
    });
    return memoria;
  }

  function cartao(rascunho) {
    const anos = new Date().getFullYear() + 1;
    const campoData = field('Quando aconteceu', {
      name: 'data',
      type: 'date',
      value: rascunho.quando || '',
      max: `${anos}-12-31`,
      hint: 'Se só souberes o ano, deixa o dia 1.',
    });
    const data = campoData.querySelector('input');
    const emocoes = h(
      'div.chips',
      {},
      EMOTIONS.map((emocao) =>
        h(
          'label.chip',
          {},
          h('input', {
            type: 'checkbox',
            name: 'emocoes',
            value: emocao.id,
            checked: (rascunho.emocoes || []).includes(emocao.id),
          }),
          h('span', {}, emocao.name),
        ),
      ),
    );
    const quandoValores = () => {
      const valor = data.value;
      if (!valor) return { quando: '', precisao: 'dia' };
      // A precisão vem do que ficou preenchido: só o ano, o mês, ou o dia todo.
      if (valor.endsWith('-01-01')) {
        return { quando: `${valor.slice(0, 4)}-01-01`, precisao: 'ano' };
      }
      if (valor.endsWith('-01')) return { quando: valor, precisao: 'mes' };
      return { quando: valor, precisao: 'dia' };
    };
    const nota = rascunho.nota ? h('p.meta.nota-importacao', {}, rascunho.nota) : null;
    const formulario = form(
      async (valores) => {
        const { quando, precisao } = quandoValores();
        const revisado = { ...rascunho, quando, precisao };
        const memoria = guardarComoMemoria(revisado, {
          ...valores,
          emocoes: valores.emocoes || [],
          quando,
        });
        toast(`«${memoria.title}» entrou no livro.`);
      },
      { submit: 'Guardar no livro' },
      field('Título', {
        name: 'titulo',
        required: true,
        maxlength: 160,
        value: rascunho.titulo,
        'data-key': `${rascunho.id}-titulo`,
      }),
      field('Etapa da vida', {
        name: 'etapa',
        as: 'select',
        options: STAGES.map((s) => [s.id, s.name]),
        value: rascunho.etapa,
      }),
      h(
        'div.field',
        {},
        h('label', {}, 'Quando aconteceu'),
        data,
        h('p.hint', {}, 'Se só souberes o ano, deixa o dia 1.'),
      ),
      field('O que aconteceu', {
        name: 'narrativa',
        as: 'textarea',
        rows: 6,
        required: true,
        value: rascunho.narrativa,
        'data-key': `${rascunho.id}-narrativa`,
      }),
      h(
        'div.columns',
        {},
        field('Pessoas', { name: 'pessoas', maxlength: 500, value: rascunho.pessoas }),
        field('Lugar', { name: 'lugar', maxlength: 200, value: rascunho.lugar }),
        field('Bens', { name: 'bens', maxlength: 500, value: rascunho.bens }),
      ),
      h('div.field', {}, h('span.label', {}, 'O que sentiste'), emocoes),
      nota,
    );
    return h(
      'li.rascunho',
      {},
      h(
        'p.meta',
        {},
        `Rascunho de ${quandoDoRascunho(rascunho)} · ${stageById(rascunho.etapa).name}${rascunho.origem ? ` · ${rascunho.origem}` : ''}`,
      ),
      formulario,
      h(
        'div.actions',
        {},
        button(
          'Descartar',
          async () => {
            if (
              !(await confirmAction('Descartar este rascunho?', 'Não entra no livro.', 'Descartar'))
            )
              return;
            await apagarRascunho(rascunho.id);
            toast('Rascunho descartado.');
          },
          { kind: 'quiet' },
        ),
      ),
    );
  }

  const listaRascunhos = live(ctx, () => {
    const todos = ctx.repo.all('rascunhos');
    if (!todos.length) {
      return empty('Não há rascunhos à espera. Importa um ficheiro para começares.');
    }
    return h(
      'div',
      {},
      h(
        'div.actions',
        {},
        button(
          'Guardar todos',
          async () => {
            if (
              !(await confirmAction(
                `Guardar ${todos.length} memórias no livro?`,
                'Cada uma entra como está. Podes editá-las depois.',
                'Guardar todas',
              ))
            )
              return;
            const memorias = todos.map((r) =>
              guardarComoMemoria(r, {
                titulo: r.titulo,
                etapa: r.etapa,
                narrativa: r.narrativa,
                pessoas: r.pessoas,
                lugar: r.lugar,
                bens: r.bens,
                emocoes: r.emocoes,
                quando: r.quando,
              }),
            );
            await ctx.repo.commit({ remove: todos.map((r) => ['rascunhos', r.id]) });
            toast(`${plural(memorias.length, 'memória guardada', 'memórias guardadas')}.`);
          },
          { kind: 'primary' },
        ),
        button(
          'Descartar todos',
          async () => {
            if (
              !(await confirmAction(
                'Descartar todos os rascunhos?',
                'Nada disto entra no livro.',
                'Descartar',
              ))
            )
              return;
            await ctx.repo.commit({ remove: todos.map((r) => ['rascunhos', r.id]) });
            toast('Rascunhos descartados.');
          },
          { kind: 'quiet' },
        ),
      ),
      h('ol.records.rascunhos', {}, todos.map(cartao)),
    );
  });

  return h(
    'div',
    {},
    pageHead(
      'Importar',
      'Já tens a vida escrita ou gravada? Traz o ficheiro e eu divido-o em memórias.',
    ),
    h(
      'section.sheet',
      {},
      h('h2', {}, '1. Trazer o conteúdo'),
      h(
        'p.hint',
        {},
        'Um caderno digitalizado em texto, um documento, uma gravação ou um vídeo. O que vier de um ficheiro fica em rascunho — só entra no livro o que aprovares.',
      ),
      escolher,
      estadoLeitura,
      listaFontes,
      h(
        'div.field',
        {},
        h('label', { for: 'texto-importado' }, 'Ou cola o texto'),
        textoReunido,
        h(
          'p.hint',
          { id: 'texto-importado' },
          'Texto de um email, de uma mensagem, de um caderno copiado à mão.',
        ),
      ),
    ),
    h(
      'section.sheet',
      {},
      h('h2', {}, '2. Dividir em memórias'),
      h(
        'p.hint',
        {},
        'O texto é dividido por acontecimentos, com etapa, data e emoções deduzidas só do que lá está. Nada é inventado: o que ficar incerto aparece na nota do rascunho.',
      ),
      h('div.actions', {}, dividir),
      estadoDivisao,
    ),
    h('section.sheet', {}, h('h2', {}, '3. Rever e guardar'), listaRascunhos),
    honesty(
      'O texto que importas passa pelo servidor para ser dividido em memórias e não fica guardado lá. Os rascunhos ficam no teu dispositivo, sincronizados se tiveres a conta ligada, e nenhum entra no livro, na linha do tempo ou na busca antes de o guardares.',
    ),
  );
}

/** Ficheiro → base64, sem o prefixo `data:` que o browser acrescenta. */
function base64DeFicheiro(ficheiro) {
  return new Promise((resolve, reject) => {
    const leitor = new FileReader();
    leitor.onload = () => resolve(String(leitor.result || '').replace(/^data:[^,]*,/, ''));
    leitor.onerror = () => reject(new Error('Não consegui ler este ficheiro.'));
    leitor.readAsDataURL(ficheiro);
  });
}
