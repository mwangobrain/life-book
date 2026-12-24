/**
 * Vida Digital — painel "As minhas fontes" (§13).
 *
 * O utilizador acrescenta um link, um documento ou um texto colado; o servidor
 * extrai o texto e o Gemini propõe título, narrativa, factos e etapa. Nada entra
 * na história antes de o utilizador aprovar — e a versão dele é a que fica.
 */
import { h, live } from '../ui/dom.js';
import { empty, linkButton } from '../ui/components.js';
import { field, form, button } from '../ui/forms.js';
import { confirmAction, toast } from '../ui/feedback.js';
import { STAGES } from '../core/constants.js';
import {
  VIDA_SOURCE_ESTADOS,
  VIDA_SOURCE_TIPOS,
  factsFromText,
  factsToText,
  memoryFromSource,
  sourceFromServer,
  sourceTypeLabel,
} from '../core/vida.js';
import { formatDateTime } from '../core/dates.js';
import { ApiError, NetworkError } from '../services/api.js';

const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
const MAX_TEXT_CHARS = 200000;
const FACT_FIELDS = [
  ['datas', 'Datas', 'Ex.: 2019-05-01, 2019'],
  ['pessoas', 'Pessoas', 'Nomes separados por vírgulas.'],
  ['lugares', 'Lugares', 'Cidades ou sítios.'],
  ['temas', 'Temas', 'Ex.: família, trabalho, viagens.'],
];

const isOnline = () => navigator.onLine !== false;

/** Mensagem para o utilizador a partir do erro da API. */
function explain(error) {
  if (error instanceof ApiError) {
    if (error.code === 'vida_unavailable') {
      const missing = (error.details && error.details.missing) || [];
      return `O servidor ainda não tem as chaves necessárias${missing.length ? ` (${missing.join(' e ')})` : ''}. Sem elas não há extração nem proposta — pede a quem gere o servidor para as configurar.`;
    }
    if (error.code === 'source_extraction_failed') {
      return error.message || 'Não consegui ler esta fonte. Podes copiar o texto e colá-lo à mão.';
    }
    if (error.code === 'source_locked') {
      return 'Esta fonte já foi aprovada ou rejeitada e não se altera mais.';
    }
    if (error.code === 'provider_timeout') {
      return 'A leitura demorou demasiado tempo. Tenta outra vez.';
    }
    if (error.code === 'provider_error') {
      return 'O serviço de leitura ou de narrativa não respondeu agora. Tenta outra vez daqui a pouco.';
    }
    if (error.status === 413 || error.code === 'payload_too_large') {
      return `O documento é demasiado grande. O limite é ${Math.round(MAX_DOCUMENT_BYTES / (1024 * 1024))} MB.`;
    }
    if (error.status === 429) {
      return 'Acrescentaste demasiadas fontes seguidas. O limite é 10 por hora.';
    }
  }
  if (error instanceof NetworkError) {
    return 'Não consegui falar com o servidor. A extração precisa de ligação; tenta outra vez quando voltares a estar online.';
  }
  return error.message || 'Não foi possível concluir.';
}

/** Ficheiro do formulário → base64, sem espalhar bytes aos milhares numa chamada. */
async function fileToBase64(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function isHttpUrl(value) {
  try {
    const url = new URL(String(value).trim());
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

export function sourcesPanel(ctx) {
  const api = () => ctx.sync.api();
  let items = [];
  let state = 'idle'; // idle | loading | ready | error | sem-conta | offline
  let errorText = '';
  let loaded = false;

  const status = h('p.meta', { role: 'status', 'aria-live': 'polite' });

  const setStatus = (text) => {
    status.textContent = text;
  };

  async function load() {
    const remote = api();
    if (!remote) {
      state = 'sem-conta';
      loaded = true;
      list.refresh();
      return;
    }
    if (!isOnline()) {
      state = 'offline';
      loaded = true;
      list.refresh();
      return;
    }
    state = 'loading';
    list.refresh();
    try {
      items = (await remote.vidaSources()).map(sourceFromServer);
      state = 'ready';
    } catch (error) {
      state = 'error';
      errorText = explain(error);
    }
    loaded = true;
    list.refresh();
  }

  /** Guarda a fonte devolvida pelo servidor e volta a desenhar. */
  function remember(raw) {
    const source = sourceFromServer(raw);
    items = [source, ...items.filter((s) => s.id !== source.id)];
    return source;
  }

  async function guardarEdicao(source, formNode) {
    const remote = api();
    if (!remote || !isOnline())
      throw new Error('Sem ligação ao servidor: as alterações não podem ser gravadas.');
    const values = {
      titulo: formNode.querySelector('[name="titulo"]').value.trim(),
      narrativa: formNode.querySelector('[name="narrativa"]').value.trim(),
      etapa: formNode.querySelector('[name="etapa"]').value,
      factos: Object.fromEntries(
        FACT_FIELDS.map(([key]) => {
          const input = formNode.querySelector(`[name="factos-${key}"]`);
          return [key, factsFromText(input ? input.value : '')];
        }),
      ),
    };
    const data = await remote.vidaUpdateSource(source.id, values);
    remember(data.source);
    list.refresh();
    setStatus('Alterações guardadas. Aprova quando estiver como queres.');
    toast('Proposta guardada.');
  }

  async function aprovar(source) {
    const remote = api();
    if (!remote || !isOnline())
      throw new Error('Sem ligação ao servidor: não é possível aprovar agora.');
    const data = await remote.vidaApproveSource(source.id);
    const updated = remember(data.source);
    const memory = data.memoria || memoryFromSource(updated);
    await ctx.repo.commit({ put: [['memories', memory]] });
    list.refresh();
    setStatus('Memória criada a partir desta fonte. Já aparece na linha do tempo e no livro.');
    toast('Memória criada.');
  }

  async function rejeitar(source) {
    const ok = await confirmAction(
      'Rejeitar esta fonte?',
      'Fica arquivada e não entra na história. O texto continua guardado até apagares a fonte.',
      'Rejeitar',
    );
    if (!ok) return;
    const remote = api();
    if (!remote || !isOnline())
      throw new Error('Sem ligação ao servidor: não é possível rejeitar agora.');
    const data = await remote.vidaRejectSource(source.id);
    remember(data.source);
    list.refresh();
    setStatus('Fonte rejeitada: fica fora da história.');
    toast('Fonte rejeitada.');
  }

  async function apagar(source) {
    const ok = await confirmAction(
      'Apagar esta fonte?',
      'O texto guardado é apagado. Não há como desfazer.',
      'Apagar',
    );
    if (!ok) return;
    const remote = api();
    if (!remote || !isOnline())
      throw new Error('Sem ligação ao servidor: não é possível apagar agora.');
    await remote.vidaDeleteSource(source.id);
    items = items.filter((s) => s.id !== source.id);
    list.refresh();
    setStatus('Fonte apagada.');
    toast('Fonte apagada.');
  }

  function editor(source) {
    const node = h(
      'div.source-editor',
      {},
      h(
        'div.columns',
        {},
        field('Título', {
          name: 'titulo',
          value: source.titulo,
          required: true,
          maxlength: 200,
          'data-key': `${source.id}-titulo`,
        }),
        field('Etapa da vida', {
          as: 'select',
          name: 'etapa',
          value: source.etapa,
          required: true,
          options: STAGES.map((s) => [s.id, s.name]),
          'data-key': `${source.id}-etapa`,
        }),
      ),
      field('Narrativa', {
        as: 'textarea',
        name: 'narrativa',
        value: source.narrativa,
        required: true,
        rows: 8,
        maxlength: 20000,
        hint: 'A tua versão é a final: o servidor nunca a reescreve.',
        'data-key': `${source.id}-narrativa`,
      }),
      h(
        'fieldset.facts',
        {},
        h('legend', {}, 'Factos'),
        h(
          'div.columns',
          {},
          ...FACT_FIELDS.map(([key, label, hint]) =>
            field(label, {
              name: `factos-${key}`,
              value: factsToText(source.factos[key]),
              hint,
              'data-key': `${source.id}-${key}`,
            }),
          ),
        ),
      ),
      h(
        'div.actions',
        {},
        button('Guardar alterações', () => guardarEdicao(source, node), { kind: 'quiet' }),
        button('Aprovar', () => aprovar(source), { kind: 'primary' }),
        button('Rejeitar', () => rejeitar(source), { kind: 'danger' }),
      ),
    );
    return node;
  }

  function card(source) {
    return h(
      'li.source',
      { 'data-estado': source.estado },
      h(
        'div.source-head',
        {},
        h('h3', {}, source.titulo),
        h(
          'p.meta',
          {},
          h('span', {}, sourceTypeLabel(source.tipo)),
          h('span.badge', { 'data-estado': source.estado }, VIDA_SOURCE_ESTADOS[source.estado]),
          source.nome && h('span', {}, source.nome),
          source.caracteres ? h('span', {}, `${source.caracteres} caracteres`) : null,
          source.criadaEm && h('span', {}, formatDateTime(source.criadaEm)),
        ),
      ),
      source.url &&
        h(
          'p',
          {},
          h('a', { href: source.url, target: '_blank', rel: 'noopener noreferrer' }, source.url),
        ),
      source.estado === 'proposta'
        ? editor(source)
        : h(
            'div',
            {},
            h('p.prewrap', {}, source.narrativa),
            source.estado === 'aprovada' &&
              h('p.meta', {}, 'Já está na história, como memória criada a partir desta fonte.'),
            source.estado === 'rejeitada' && h('p.meta', {}, 'Fora da história.'),
          ),
      h(
        'div.actions',
        {},
        button('Apagar fonte', () => apagar(source), { kind: 'danger' }),
      ),
    );
  }

  const list = live(ctx, () => {
    if (state === 'sem-conta') {
      return [
        h(
          'p',
          {},
          'As fontes próprias precisam de uma conta ligada ao servidor — é lá que o texto é lido e a proposta é feita.',
        ),
        linkButton('Ligar a conta em Os meus dados', 'dados', {}, 'primary'),
      ];
    }
    if (state === 'offline') {
      return h(
        'div.warning',
        {},
        h(
          'p',
          {},
          'Estás offline. As fontes são lidas e propostas no servidor; volta a ter ligação para as ver ou acrescentar.',
        ),
      );
    }
    if (state === 'loading' || (!loaded && state === 'idle')) {
      return h('p.meta', { role: 'status' }, 'A ler as tuas fontes…');
    }
    if (state === 'error') {
      return h(
        'div.warning',
        {},
        h('p', {}, errorText),
        button('Tentar outra vez', load, { kind: 'quiet' }),
      );
    }
    if (!items.length) {
      return empty(
        'Ainda não acrescentaste fontes próprias. Um perfil, um artigo teu ou um documento publicado podem virar memória.',
      );
    }
    return h('ul.records.sources', {}, items.map(card));
  });

  const addForm = form(
    async (values, formNode) => {
      const remote = api();
      if (!remote || !isOnline()) {
        throw new Error('Sem ligação ao servidor: não é possível acrescentar fontes agora.');
      }
      const tipo = String(values.tipo || 'perfil');
      let body;
      if (tipo === 'documento') {
        const file = values.ficheiro;
        if (!(file instanceof File) || !file.size)
          throw new Error('Escolhe um ficheiro PDF, DOCX ou TXT.');
        if (file.size > MAX_DOCUMENT_BYTES) {
          throw new Error(
            `O documento tem de ter no máximo ${Math.round(MAX_DOCUMENT_BYTES / (1024 * 1024))} MB.`,
          );
        }
        body = {
          tipo,
          nome: file.name,
          mime: file.type,
          conteudo: await fileToBase64(file),
        };
      } else if (tipo === 'texto') {
        const texto = String(values.texto || '').trim();
        if (texto.length < 40) throw new Error('Escreve pelo menos 40 caracteres de texto.');
        if (texto.length > MAX_TEXT_CHARS) {
          throw new Error(`O texto tem de ter no máximo ${MAX_TEXT_CHARS} caracteres.`);
        }
        body = { tipo, nome: String(values.nome || '').trim(), texto };
      } else {
        const url = String(values.url || '').trim();
        if (!isHttpUrl(url))
          throw new Error('Escreve um endereço que comece por http:// ou https://');
        body = { tipo, url };
      }

      setStatus('A ler a fonte e a preparar a proposta… pode levar até um minuto.');
      try {
        const data = await remote.vidaCreateSource(body);
        remember(data.source);
        formNode.reset();
        syncFields(formNode);
        list.refresh();
        setStatus('Fonte acrescentada. Revê a proposta e aprova, corrige ou rejeita.');
        toast('Fonte acrescentada.');
      } catch (error) {
        setStatus('');
        throw new Error(explain(error));
      }
    },
    { class: 'sheet', submit: 'Ler a fonte e propor' },
    field('O que queres acrescentar?', {
      as: 'select',
      name: 'tipo',
      options: VIDA_SOURCE_TIPOS,
      required: true,
      onchange: (event) => syncFields(event.target.closest('form')),
    }),
    h(
      'div',
      { 'data-group': 'link' },
      field('Endereço da página', {
        name: 'url',
        type: 'url',
        inputmode: 'url',
        maxlength: 2048,
        required: true,
        hint: 'Um perfil público ou um artigo da tua autoria.',
      }),
    ),
    h(
      'div',
      { 'data-group': 'documento', hidden: true },
      field('Documento publicado', {
        name: 'ficheiro',
        type: 'file',
        required: true,
        accept:
          '.pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain',
        hint: `PDF, DOCX ou TXT, até ${Math.round(MAX_DOCUMENT_BYTES / (1024 * 1024))} MB. As imagens ficam para depois.`,
      }),
    ),
    h(
      'div',
      { 'data-group': 'texto', hidden: true },
      field('Nome da fonte', {
        name: 'nome',
        maxlength: 200,
        hint: 'Onde o texto apareceu: um livro, uma revista, uma publicação.',
      }),
      field('Texto', {
        as: 'textarea',
        name: 'texto',
        rows: 10,
        maxlength: MAX_TEXT_CHARS,
        required: true,
        hint: 'Usa isto quando a página está atrás de um início de sessão ou a extração falha.',
      }),
    ),
  );

  /** Mostra só o grupo do tipo escolhido e desativa o resto (não vai no formulário). */
  function syncFields(formNode) {
    if (!formNode) return;
    const tipo = formNode.querySelector('[name="tipo"]').value;
    const byGroup = {
      link: tipo === 'perfil' || tipo === 'artigo',
      documento: tipo === 'documento',
      texto: tipo === 'texto',
    };
    Object.entries(byGroup).forEach(([group, visible]) => {
      const box = formNode.querySelector(`[data-group="${group}"]`);
      if (!box) return;
      box.hidden = !visible;
      box.querySelectorAll('input, textarea').forEach((control) => {
        control.disabled = !visible;
      });
    });
  }
  syncFields(addForm);

  load();

  return h(
    'section.sources-panel',
    { 'aria-labelledby': 'fontes-titulo' },
    h('h2', { id: 'fontes-titulo' }, 'As minhas fontes'),
    h(
      'p.lead',
      {},
      'Acrescenta um perfil, um artigo teu ou um documento publicado. O servidor lê o texto e o Gemini propõe uma narrativa; só entra na história depois de a aprovares.',
    ),
    addForm,
    status,
    list,
    h(
      'p.meta',
      {},
      'O texto que acrescentas é guardado no servidor só para esta fonte e é apagado quando apagas a fonte. Só é enviado ao Gemini para preparar a proposta.',
    ),
  );
}
