/**
 * Biblioteca — livros escritos com IA (contrato §14).
 *
 * O autor escolhe uma das 12 categorias, o público, a extensão e as fontes do acervo;
 * o servidor escreve o índice e cada capítulo. Nada fica publicado sem revisão:
 * rascunho → editor → aprovado. Nos livros privados o texto é selado no dispositivo
 * com a palavra-passe do envelope: o servidor só vê a cifra.
 */
import { h, paragraphs } from '../ui/dom.js';
import { linkButton, pageHead } from '../ui/components.js';
import { button, choices, field, form } from '../ui/forms.js';
import { confirmAction, dialog, toast } from '../ui/feedback.js';
import { blobToDataUrl, storedImage } from '../ui/images.js';
import { sealText, openText } from '../core/crypto.js';
import { MIN_ENVELOPE_PASSWORD } from '../core/seals.js';
import { ApiError, NetworkError } from '../services/api.js';
import { saveFile } from '../services/platform.js';
import { formatDateTime } from '../core/dates.js';
import {
  CATEGORIA_ALBUM,
  ESTADOS_CAPITULO,
  ESTADOS_LIVRO,
  ETAPAS,
  MAX_FOTOS_CAPITULO,
  MAX_INSTRUCAO,
  MAX_LADO_FOTO,
  MAX_PALAVRAS,
  aadDoCapitulo,
  albumVazio,
  atribuirFoto,
  avisoDeTamanho,
  bytesDoHtml,
  capitulosParaPaginas,
  contarPalavras,
  dentroDoLimite,
  escolherFotos,
  fotosDoAcervo,
  fotosDoCapitulo,
  legendaDaFoto,
  legendaEmUso,
  livroEmHtml,
  lerAlbum,
  materialDoAcervo,
  megabytes,
  nomeDeFicheiro,
} from '../core/biblioteca.js';
import { buildEpub, buildPdf, livroParaExportar, nomeDeExportacao } from '../core/export-book.js';

const isOnline = () => navigator.onLine !== false;

const PAGINAS = [20, 40, 60, 100, 150, 200, 300];

/** Tons do livro do zero (§25). Os mesmos ids do servidor. */
const TONS = [
  ['afetuoso', 'Afetuoso, como quem conta a um filho'],
  ['sobrio', 'Sóbrio e direto'],
  ['cientifico', 'Rigoroso, com datas e fontes'],
  ['conversado', 'Conversado, com a voz do dia a dia'],
  ['literario', 'Literário, com cuidado na frase'],
];

/** Mensagem para o leitor a partir do erro da API. */
function explicar(error) {
  if (error instanceof ApiError) {
    if (error.code === 'books_unavailable') {
      const missing = (error.details && error.details.missing) || [];
      return `O servidor ainda não tem a chave da escrita${
        missing.length ? ` (${missing.join(' e ')})` : ''
      }. Pede a quem gere o servidor para a configurar.`;
    }
    if (error.code === 'book_locked') {
      return error.message || 'Este livro já está fechado e não se altera.';
    }
    if (error.code === 'book_no_outline') return 'Propõe primeiro o índice do livro.';
    if (error.code === 'book_incomplete') {
      const numeros = (error.details && error.details.capitulos) || [];
      return `Ainda há capítulos por escrever${numeros.length ? `: ${numeros.join(', ')}` : ''}.`;
    }
    if (error.code === 'provider_timeout')
      return 'A escrita demorou demasiado tempo. Tenta outra vez.';
    if (error.code === 'provider_error') {
      return 'O serviço de escrita não respondeu como esperado. Tenta outra vez daqui a pouco.';
    }
    if (error.status === 429) {
      return 'Já pediste 5 escritas nesta hora (índices, capítulos ou melhorias). Espera um pouco antes de mais.';
    }
    if (error.status === 422 && error.details && error.details.fields) {
      return Object.values(error.details.fields).join(' ');
    }
  }
  if (error instanceof NetworkError) {
    return 'Não consegui falar com o servidor. A escrita precisa de ligação; tenta outra vez quando voltares a estar online.';
  }
  return error.message || 'Não foi possível concluir.';
}

/** Erro já explicado, para o botão mostrar o aviso certo. */
const falha = (error) => {
  throw new Error(explicar(error));
};

/** Cópia em ficheiro, sem tocar no servidor. */
function descarregar(nome, conteudo) {
  const url = URL.createObjectURL(new Blob([conteudo], { type: 'text/html;charset=utf-8' }));
  const a = h('a', { href: url, download: nome });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function render(ctx) {
  const api = () => ctx.sync.api();
  let estado = 'carregando'; // carregando | sem-conta | offline | erro | pronto
  let erro = '';
  let categorias = [];
  let livros = [];
  let tela = { nome: 'biblioteca' };
  let livro = null;
  let capitulos = [];
  let aberto = null; // { numero, titulo, resumo, texto } desbloqueado nesta sessão
  // "Melhorar": o que o autor escreveu e o texto de antes, para poder descartar.
  let pedidoMelhoria = '';
  let antesDaMelhoria = null; // { numero, aberto } — volta aqui ao descartar
  let ocupado = '';
  // Títulos do índice de um livro privado: só existem nesta sessão (o servidor não os guarda).
  let indicePrivado = [];
  // Fotografias do álbum (só a categoria `album-ilustrado`) e os ficheiros que já não
  // estão no acervo. A composição é toda local: o servidor continua a escrever só o texto.
  let album = albumVazio();
  let fotosEmFalta = new Set();

  const perfil = () => ctx.repo.profile() || {};

  /** Pede a palavra-passe do envelope. Sem resposta, devolve null. */
  const pedirPalavraPasse = ({ titulo, nova }) =>
    dialog(titulo, (close) => {
      ctx.onLeave(() => close(null));
      return [
        form(
          async (values) => {
            const frase = String(values.password || '');
            if (nova) {
              if (frase.length < MIN_ENVELOPE_PASSWORD) {
                throw new Error(
                  `A palavra-passe precisa de pelo menos ${MIN_ENVELOPE_PASSWORD} caracteres.`,
                );
              }
              if (frase !== values.password2) throw new Error('As palavras-passe não são iguais.');
            }
            close(frase);
          },
          {
            submit: nova ? 'Selar com esta palavra-passe' : 'Abrir',
            secondary: [
              h('button.btn', { type: 'button', onclick: () => close(null) }, 'Cancelar'),
            ],
            autocomplete: 'off',
          },
          field('Palavra-passe do envelope', {
            name: 'password',
            type: 'password',
            required: true,
            autocomplete: nova ? 'new-password' : 'off',
            autofocus: true,
          }),
          nova &&
            field('Repete a palavra-passe', {
              name: 'password2',
              type: 'password',
              required: true,
              autocomplete: 'new-password',
            }),
        ),
        h(
          'p.hint',
          {},
          'A palavra-passe não fica guardada em lado nenhum. Sem ela, o capítulo não volta a abrir.',
        ),
      ];
    });

  async function carregar() {
    const remote = api();
    if (!remote) {
      estado = 'sem-conta';
      return pintar();
    }
    if (!isOnline()) {
      estado = 'offline';
      return pintar();
    }
    estado = 'carregando';
    pintar();
    try {
      const [listaCategorias, lista] = await Promise.all([
        remote.booksCategories(),
        remote.books(),
      ]);
      categorias = listaCategorias;
      livros = lista;
      estado = 'pronto';
    } catch (error) {
      estado = 'erro';
      erro = explicar(error);
    }
    pintar();
  }

  // ————— Fotografias do álbum (composição local) —————

  /** Onde fica o álbum deste livro: no dispositivo de cada perfil, fora do servidor. */
  const chaveDoAlbum = (bookId) => `album:${ctx.profileId || ''}:${bookId}`;

  const ehAlbum = () => Boolean(livro) && livro.categoria === CATEGORIA_ALBUM;

  const memoriaDoAlbum = () => ctx.repo.all('memories');

  /** O blob da fotografia, ou null quando o ficheiro já não está neste dispositivo. */
  async function lerBlob(imageId) {
    try {
      return await ctx.repo.blob(imageId);
    } catch {
      return null;
    }
  }

  /** Lê o álbum do dispositivo e vê que fotografias ainda cá estão. */
  async function carregarAlbum() {
    album = albumVazio();
    fotosEmFalta = new Set();
    if (!livro || !ctx.repo.device) return;
    try {
      album = lerAlbum(await ctx.repo.device(chaveDoAlbum(livro.id)));
    } catch {
      album = albumVazio();
    }
    if (!ctx.repo.blob) return;
    const emFalta = new Set();
    for (const foto of album.fotos) {
      if (!(await lerBlob(foto.imageId))) emFalta.add(foto.imageId);
    }
    fotosEmFalta = emFalta;
  }

  async function guardarAlbum() {
    if (!livro || !ctx.repo.setDevice) return;
    await ctx.repo.setDevice(chaveDoAlbum(livro.id), album);
  }

  /** Atribui uma fotografia a um capítulo e guarda a composição. */
  async function juntarAoCapítulo(imageId, numero) {
    try {
      album = atribuirFoto(album, imageId, numero === '' ? null : numero);
      await guardarAlbum();
      pintar();
    } catch (error) {
      toast(error.message || 'Não foi possível atribuir a fotografia.', 'error');
    }
  }

  /** Guarda a legenda escrita pelo autor. */
  async function mudarLegenda(imageId, legenda) {
    try {
      album = legendaDaFoto(album, imageId, legenda);
      await guardarAlbum();
      toast('Legenda guardada.');
      pintar();
    } catch (error) {
      toast(error.message || 'Não foi possível guardar a legenda.', 'error');
    }
  }

  /** Fotografias escolhidas no acervo, para o assistente e para o diálogo do livro. */
  const escolherNoAcervo = () => fotosDoAcervo(memoriaDoAlbum());

  async function abrirLivro(id) {
    const dados = await api().bookOne(id);
    livro = dados.book;
    capitulos = dados.chapters;
    aberto = null;
    antesDaMelhoria = null;
    pedidoMelhoria = '';
    await carregarAlbum();
    tela = { nome: 'livro' };
    pintar();
  }

  async function apagar(book) {
    const ok = await confirmAction(
      'Apagar este livro?',
      'O livro e os capítulos escritos são apagados. Não há como desfazer.',
      'Apagar',
    );
    if (!ok) return;
    try {
      await api().deleteBook(book.id);
      livros = livros.filter((l) => l.id !== book.id);
      if (tela.nome === 'livro' && livro && livro.id === book.id) tela = { nome: 'biblioteca' };
      toast('Livro apagado.');
      pintar();
    } catch (error) {
      falha(error);
    }
  }

  async function refazerIndice() {
    try {
      ocupado = 'A escrever um novo índice… pode levar até um minuto.';
      pintar();
      const material = materialDoAcervo(ctx.repo, {
        fontes: livro.fontes,
        etapas: livro.etapas,
      });
      const dados = await api().booksOutline(livro.id, { material });
      livro = dados.book;
      capitulos = dados.chapters;
      toast('Índice pronto.');
    } catch (error) {
      toast(explicar(error), 'error');
    }
    ocupado = '';
    pintar();
  }

  async function aprovarLivro() {
    try {
      const dados = await api().updateBook(livro.id, { estado: 'aprovado' });
      livro = dados.book;
      toast('Livro aprovado. Já pode ser impresso e guardado.');
      pintar();
    } catch (error) {
      falha(error);
    }
  }

  async function gerarCapitulo(numero) {
    const capitulo = capitulos.find((c) => c.numero === numero);
    const anterior = aberto && aberto.numero === numero - 1 ? aberto.texto : '';
    antesDaMelhoria = null;
    pedidoMelhoria = '';
    try {
      ocupado = `A escrever o capítulo ${numero}… pode levar até um minuto.`;
      pintar();
      const material = materialDoAcervo(ctx.repo, {
        fontes: livro.fontes,
        etapas: livro.etapas,
      });
      const dados = await api().booksGenerateChapter(livro.id, numero, {
        material,
        anterior: String(anterior || '').slice(-600),
        titulo: capitulo && !capitulo.titulo ? tituloEmMemoria(numero) : undefined,
        resumo: capitulo && !capitulo.resumo ? resumoEmMemoria(numero) : undefined,
      });
      livro = dados.book;
      capitulos = capitulos.map((c) => (c.numero === numero ? { ...c, ...dados.chapter } : c));
      aberto = {
        numero,
        titulo: dados.chapter.titulo || tituloEmMemoria(numero),
        resumo: dados.chapter.resumo || resumoEmMemoria(numero),
        texto: dados.chapter.texto,
      };
      tela = { nome: 'capitulo', numero };
      toast(
        livro.privado
          ? 'Capítulo escrito. Sela-o para o guardar: o servidor não fica com o texto.'
          : 'Capítulo escrito. Revê, corrige e guarda.',
      );
    } catch (error) {
      toast(explicar(error), 'error');
    }
    ocupado = '';
    pintar();
  }

  /**
   * Melhorar: a IA reescreve a partir do que o autor escreve (§14.6).
   * O texto do editor vai como rascunho quando existe; o resultado substitui o
   * editor mas não é guardado — o autor guarda ou descarta.
   */
  async function melhorarCapitulo(numero, instrucao, textoDoEditor) {
    const capitulo = capitulos.find((c) => c.numero === numero);
    const pedido = String(instrucao || '').slice(0, MAX_INSTRUCAO);
    const editor = String(textoDoEditor || '').trim();
    if (!pedido.trim() && !editor) {
      toast('Escreve o que queres melhorar, ou o texto do capítulo a reescrever.', 'error');
      return;
    }
    // O que está no editor passa a ser o texto aberto: um erro não apaga o que o autor escreveu.
    const antes = {
      numero,
      titulo:
        (aberto && aberto.numero === numero && aberto.titulo) ||
        (capitulo && capitulo.titulo) ||
        tituloEmMemoria(numero),
      resumo:
        (aberto && aberto.numero === numero && aberto.resumo) ||
        (capitulo && capitulo.resumo) ||
        resumoEmMemoria(numero),
      texto: String(textoDoEditor || ''),
    };
    aberto = antes;
    try {
      ocupado = `A melhorar o capítulo ${numero}… pode levar até um minuto.`;
      pintar();
      const material = materialDoAcervo(ctx.repo, {
        fontes: livro.fontes,
        etapas: livro.etapas,
      });
      const dados = await api().booksImproveChapter(livro.id, numero, {
        instrucao: pedido.trim(),
        rascunho: editor,
        material,
        titulo: capitulo && !capitulo.titulo ? tituloEmMemoria(numero) : undefined,
        resumo: capitulo && !capitulo.resumo ? resumoEmMemoria(numero) : undefined,
      });
      aberto = {
        numero,
        titulo: dados.chapter.titulo || antes.titulo,
        resumo: dados.chapter.resumo || antes.resumo,
        texto: dados.chapter.texto,
      };
      antesDaMelhoria = { numero, aberto: antes };
      pedidoMelhoria = '';
      tela = { nome: 'capitulo', numero };
      toast(
        dados.chapter.truncado
          ? `Texto reescrito e cortado no limite de ${MAX_PALAVRAS} palavras. Ainda não está guardado.`
          : 'Texto reescrito a partir do que escreveste. Ainda não está guardado: guarda para o manter, ou descarta.',
      );
    } catch (error) {
      toast(explicar(error), 'error');
    }
    ocupado = '';
    pintar();
  }

  const tituloEmMemoria = (numero) => {
    const achado = indicePrivado.find((c) => c.numero === numero);
    return achado ? achado.titulo : aberto && aberto.numero === numero ? aberto.titulo : '';
  };
  const resumoEmMemoria = (numero) => {
    const achado = indicePrivado.find((c) => c.numero === numero);
    return achado ? achado.resumo : '';
  };

  async function abrirCapitulo(numero) {
    const capitulo = capitulos.find((c) => c.numero === numero);
    if (aberto && aberto.numero === numero) {
      tela = { nome: 'capitulo', numero };
      return pintar();
    }
    if (livro.privado && capitulo && capitulo.cifrado) {
      const frase = await pedirPalavraPasse({ titulo: `Abrir o capítulo ${numero}`, nova: false });
      if (!frase) return;
      try {
        const texto = await openText(capitulo.cifrado, frase, aadDoCapitulo(livro.id, numero));
        const conteudo = JSON.parse(texto);
        aberto = {
          numero,
          titulo: conteudo.titulo || '',
          resumo: conteudo.resumo || '',
          texto: conteudo.texto || '',
        };
      } catch (error) {
        toast(
          error.name === 'WrongPasswordError'
            ? 'A palavra-passe não abre este capítulo, ou o capítulo foi alterado.'
            : 'Não consegui abrir este capítulo.',
          'error',
        );
        return;
      }
    }
    tela = { nome: 'capitulo', numero };
    pintar();
  }

  async function guardarCapitulo(numero, texto) {
    const corpo = String(texto || '').trim();
    if (!corpo) throw new Error('Escreve ou gera o texto antes de guardar.');
    if (!dentroDoLimite(corpo)) {
      throw new Error(
        `O capítulo tem ${contarPalavras(corpo)} palavras; o limite é ${MAX_PALAVRAS} por capítulo.`,
      );
    }
    const palavras = contarPalavras(corpo);
    if (livro.privado) {
      const titulo = aberto ? aberto.titulo : tituloEmMemoria(numero);
      const resumo = aberto ? aberto.resumo : resumoEmMemoria(numero);
      const frase = await pedirPalavraPasse({ titulo: `Selar o capítulo ${numero}`, nova: true });
      if (!frase) return false;
      const envelope = await sealText(
        JSON.stringify({ titulo, resumo, texto: corpo }),
        frase,
        aadDoCapitulo(livro.id, numero),
      );
      const dados = await api().updateBookChapter(livro.id, numero, {
        cifrado: envelope,
        palavras,
        estado: 'revisto',
      });
      livro = dados.book;
      capitulos = capitulos.map((c) => (c.numero === numero ? { ...c, ...dados.chapter } : c));
      aberto = { numero, titulo, resumo, texto: corpo };
      antesDaMelhoria = null;
      toast('Capítulo selado e guardado. O servidor só tem a cifra.');
    } else {
      const dados = await api().updateBookChapter(livro.id, numero, {
        texto: corpo,
        estado: 'revisto',
      });
      livro = dados.book;
      capitulos = capitulos.map((c) => (c.numero === numero ? { ...c, ...dados.chapter } : c));
      aberto = { numero, titulo: dados.chapter.titulo, resumo: dados.chapter.resumo, texto: corpo };
      antesDaMelhoria = null;
      toast('Capítulo guardado. A tua versão é a final.');
    }
    return true;
  }

  async function aprovarCapitulo(numero) {
    try {
      const dados = await api().updateBookChapter(livro.id, numero, { estado: 'aprovado' });
      livro = dados.book;
      capitulos = capitulos.map((c) => (c.numero === numero ? { ...c, ...dados.chapter } : c));
      toast('Capítulo aprovado.');
      pintar();
    } catch (error) {
      falha(error);
    }
  }

  /**
   * Fotografias do álbum já em data URL, por capítulo. Uma imagem apagada do
   * acervo fica de fora: a exportação segue sem ela em vez de quebrar.
   */
  async function fotosPorCapitulo() {
    const mapa = new Map();
    if (!ehAlbum() || !ctx.repo.blob) return mapa;
    const memorias = memoriaDoAlbum();
    for (const foto of album.fotos) {
      if (foto.capitulo == null) continue;
      const blob = await lerBlob(foto.imageId);
      if (!blob) continue;
      const legenda = legendaEmUso(foto, memorias);
      const src = await blobToDataUrl(blob, MAX_LADO_FOTO);
      const lista = mapa.get(foto.capitulo) || [];
      lista.push({
        src,
        legenda,
        alt: foto.titulo ? `Fotografia: ${foto.titulo}` : 'Fotografia do acervo',
      });
      mapa.set(foto.capitulo, lista);
    }
    return mapa;
  }

  /** Todos os capítulos com texto, para imprimir e guardar. */
  async function capitulosLegiveis() {
    const lista = listaDeCapitulos();
    const fotos = await fotosPorCapitulo();
    const comFotos = (capitulo) => ({ ...capitulo, fotos: fotos.get(capitulo.numero) || [] });
    if (!livro.privado) return lista.map(comFotos);
    const frase = await pedirPalavraPasse({ titulo: 'Abrir o livro para exportar', nova: false });
    if (!frase) return null;
    const saida = [];
    for (const capitulo of lista) {
      let titulo = tituloEmMemoria(capitulo.numero);
      let texto = aberto && aberto.numero === capitulo.numero ? aberto.texto : '';
      if (capitulo.cifrado) {
        try {
          const conteudo = JSON.parse(
            await openText(capitulo.cifrado, frase, aadDoCapitulo(livro.id, capitulo.numero)),
          );
          titulo = conteudo.titulo || titulo;
          texto = conteudo.texto || texto;
        } catch {
          throw new Error('A palavra-passe não abre um dos capítulos selados.');
        }
      }
      saida.push(comFotos({ numero: capitulo.numero, titulo, texto, ficcao: capitulo.ficcao }));
    }
    return saida;
  }

  const listaDeCapitulos = () =>
    capitulos.map((c) => ({
      numero: c.numero,
      titulo: c.titulo || tituloEmMemoria(c.numero),
      texto: aberto && aberto.numero === c.numero ? aberto.texto : c.texto,
      ficcao: c.ficcao,
    }));

  /** O livro em PDF (§22): paginado no dispositivo, com as fotografias que forem JPEG. */
  async function exportarPdf() {
    try {
      const lista = await capitulosLegiveis();
      if (!lista) return;
      const conteudo = livroParaExportar({ livro, capitulos: lista, autor: perfil().fullName });
      if (!conteudo.capitulos.length) {
        toast('Ainda não há capítulos escritos para exportar.', 'error');
        return;
      }
      const bytes = buildPdf(conteudo);
      await saveFile(nomeDeExportacao(livro.titulo, 'pdf'), bytes, 'application/pdf');
      toast(`PDF do livro guardado (${megabytes(bytes.length)}).`);
      if (conteudo.fotosIgnoradas) {
        toast(`${conteudo.fotosIgnoradas} fotografia(s) ficaram de fora: o PDF só leva JPEG.`);
      }
    } catch (error) {
      toast(explicar(error), 'error');
    }
  }

  /** O livro em ePub (§22): abre em qualquer leitor de livros, com as fotografias. */
  async function exportarEpub() {
    try {
      const lista = await capitulosLegiveis();
      if (!lista) return;
      const conteudo = livroParaExportar({ livro, capitulos: lista, autor: perfil().fullName });
      if (!conteudo.capitulos.length) {
        toast('Ainda não há capítulos escritos para exportar.', 'error');
        return;
      }
      const bytes = buildEpub(conteudo);
      await saveFile(nomeDeExportacao(livro.titulo, 'epub'), bytes, 'application/epub+zip');
      toast(`ePub do livro guardado (${megabytes(bytes.length)}).`);
    } catch (error) {
      toast(explicar(error), 'error');
    }
  }

  async function guardarFicheiro() {
    try {
      const lista = await capitulosLegiveis();
      if (!lista) return;
      const html = livroEmHtml({ livro, capitulos: lista, autor: perfil().fullName });
      const bytes = bytesDoHtml(html);
      descarregar(nomeDeFicheiro(livro.titulo), html);
      toast(`Ficheiro do livro guardado (${megabytes(bytes)}).`);
      const aviso = avisoDeTamanho(bytes);
      if (aviso) toast(aviso);
    } catch (error) {
      toast(explicar(error), 'error');
    }
  }

  // ————— Peças de ecrã —————

  /** Miniaturas e caixas de escolha das fotografias do acervo. */
  function escolhaDeFotos(disponiveis, selecionadas = []) {
    return h(
      'fieldset.choices.fotos-do-acervo',
      {},
      h('legend', {}, 'Fotografias do acervo'),
      h(
        'p.hint',
        {},
        'Marca as fotografias que entram no álbum. Cada capítulo leva até 3; a associação faz-se no livro, depois do índice. Sem fotografias, o álbum cria-se na mesma.',
      ),
      disponiveis.length
        ? h(
            'ul.grelha-fotos',
            {},
            disponiveis.map((foto) =>
              h(
                'li',
                {},
                h(
                  'label.foto-escolha',
                  {},
                  h('input', {
                    type: 'checkbox',
                    name: 'fotos',
                    value: foto.imageId,
                    checked: selecionadas.includes(foto.imageId),
                  }),
                  storedImage(ctx, foto.imageId, `Fotografia de “${foto.titulo || 'memória'}”`) ||
                    h('span', {}, ''),
                  h(
                    'span.foto-texto',
                    {},
                    h('strong', {}, foto.titulo || 'Fotografia'),
                    h('small', {}, foto.legenda || 'sem legenda'),
                  ),
                ),
              ),
            ),
          )
        : h(
            'p.hint',
            {},
            'Ainda não há memórias com fotografia. Junta uma fotografia a uma memória e volta aqui.',
          ),
    );
  }

  /** Menu que diz em que capítulo a fotografia fica. */
  function seletorDeCapitulo(foto) {
    const select = h(
      'select',
      {
        'aria-label': `Capítulo da fotografia ${foto.titulo || foto.legenda || ''}`.trim(),
        onchange: () => juntarAoCapítulo(foto.imageId, select.value),
      },
      h('option', { value: '' }, 'Sem capítulo'),
      capitulos.map((c) =>
        h(
          'option',
          { value: String(c.numero), selected: foto.capitulo === c.numero },
          `${c.numero}. ${nomeDoCapitulo(c)}`,
        ),
      ),
    );
    return h('label.campo-foto', {}, 'Capítulo', select);
  }

  /** Painel do livro: fotografias escolhidas, atribuição a capítulos e legendas. */
  function painelDoAlbum() {
    const memorias = memoriaDoAlbum();
    const fotos = album.fotos;
    const porCapitulo = (numero) => fotosDoCapitulo(album, numero).length;
    return h(
      'section.album-painel.no-print',
      {},
      h('h3', {}, 'Fotografias do álbum'),
      h(
        'p.hint',
        {},
        'Arrasta uma fotografia para um capítulo, ou escolhe o capítulo no menu. Cada capítulo leva até 3 fotografias. As fotografias e as legendas ficam só neste dispositivo.',
      ),
      fotos.length
        ? h(
            'ul.fotos-album',
            {},
            fotos.map((foto) =>
              h(
                'li.foto-linha',
                {
                  draggable: 'true',
                  ondragstart: (event) => {
                    if (!event.dataTransfer) return;
                    event.dataTransfer.setData('text/plain', foto.imageId);
                    event.dataTransfer.effectAllowed = 'move';
                  },
                },
                storedImage(ctx, foto.imageId, `Fotografia de “${foto.titulo || 'memória'}”`, {
                  className: 'miniatura',
                  nota: 'A fotografia foi apagada do acervo.',
                }) || h('span', {}),
                h(
                  'div.foto-dados',
                  {},
                  h('strong', {}, foto.titulo || 'Fotografia'),
                  h(
                    'label.campo-foto',
                    {},
                    'Legenda',
                    h('input', {
                      type: 'text',
                      value: legendaEmUso(foto, memorias),
                      maxlength: 140,
                      onchange: (event) => mudarLegenda(foto.imageId, event.target.value),
                    }),
                  ),
                  seletorDeCapitulo(foto),
                ),
              ),
            ),
          )
        : h('p.hint', {}, 'Este álbum ainda não tem fotografias.'),
      h(
        'div.actions',
        {},
        button('Escolher fotografias do acervo', abrirEscolhaDeFotos, { kind: 'quiet' }),
        capitulos.length
          ? h(
              'p.meta',
              {},
              capitulos.map((c) =>
                h(
                  'span.badge',
                  { 'data-estado': porCapitulo(c.numero) ? 'gerado' : 'vazio' },
                  `Cap. ${c.numero}: ${porCapitulo(c.numero)}/${MAX_FOTOS_CAPITULO}`,
                ),
              ),
            )
          : null,
      ),
    );
  }

  /** Diálogo para juntar ou tirar fotografias depois de o livro existir. */
  async function abrirEscolhaDeFotos() {
    const disponiveis = escolherNoAcervo();
    const selecionadas = album.fotos.map((f) => f.imageId);
    const escolhidas = await dialog('Fotografias do acervo', (close) => [
      form(
        (values) => close(values.fotos || []),
        { submit: 'Guardar escolha', multi: ['fotos'] },
        escolhaDeFotos(disponiveis, selecionadas),
      ),
    ]);
    if (!escolhidas) return;
    try {
      album = escolherFotos(album, disponiveis, escolhidas);
      await guardarAlbum();
      toast(
        `${album.fotos.length} ${album.fotos.length === 1 ? 'fotografia' : 'fotografias'} no álbum.`,
      );
      pintar();
    } catch (error) {
      toast(explicar(error), 'error');
    }
  }

  /** Pranchas do capítulo no editor: a fotografia (se ainda existir) e a legenda. */
  function pranchasDoCapitulo(numero) {
    const memorias = memoriaDoAlbum();
    const fotos = fotosDoCapitulo(album, numero);
    if (!fotos.length) {
      return h('p.hint', {}, 'Este capítulo não tem fotografias: a narrativa sai sozinha.');
    }
    return h(
      'section.pranchas',
      {},
      h('h3', {}, 'Fotografias do capítulo'),
      fotos.map((foto) => {
        const emFalta = fotosEmFalta.has(foto.imageId);
        return h(
          'div.prancha',
          {},
          emFalta
            ? h(
                'div.warning',
                { role: 'status' },
                h(
                  'p',
                  {},
                  'A fotografia foi apagada do acervo: o capítulo e a exportação seguem sem ela.',
                ),
              )
            : storedImage(ctx, foto.imageId, `Fotografia de “${foto.titulo || 'memória'}”`, {
                className: 'prancha-foto',
                nota: 'A fotografia foi apagada do acervo: o capítulo e a exportação seguem sem ela.',
              }),
          h(
            'label.campo-foto',
            {},
            'Legenda',
            h('input', {
              type: 'text',
              value: legendaEmUso(foto, memorias),
              maxlength: 140,
              onchange: (event) => mudarLegenda(foto.imageId, event.target.value),
            }),
          ),
        );
      }),
    );
  }

  /** A categoria em capa genérica: sem título de livro, é a promessa do que se pode escrever. */
  function capaCategoria(categoria) {
    const abrir = () => detalheDaCategoria(categoria);
    return h(
      'li.categoria.estante-livro',
      {},
      h(
        'div.capa.capa--categoria',
        { 'data-cat': categoria.id },
        h('button.capa__alvo', {
          type: 'button',
          // O alvo cobre a capa: um clique abre o detalhe; o rato em cima mostra a sinopse.
          'aria-label': `Ver a categoria ${categoria.nome}`,
          onclick: abrir,
        }),
        h('span.capa__colecao', {}, categoria.privado ? 'Diário privado' : 'Coleção'),
        h('span.capa__titulo', {}, categoria.nome),
        h('span.capa__filete', { 'aria-hidden': 'true' }),
        h(
          'span.capa__pe',
          {},
          h('span.capa__autor', {}, `Para ${categoria.publico}`),
          h('span.capa__marca', {}, 'Por escrever'),
        ),
        h(
          'div.capa__info',
          {},
          h('span.capa__info-titulo', {}, categoria.nome),
          h('p.capa__descricao', {}, categoria.descricao),
          h(
            'button.btn.primary',
            {
              type: 'button',
              onclick: (evento) => {
                evento.stopPropagation();
                criarLivroDe(categoria);
              },
            },
            'Criar este livro',
          ),
        ),
        h('span.capa__moldura', { 'aria-hidden': 'true' }),
      ),
      h('span.estante-livro__tabua', { 'aria-hidden': 'true' }),
    );
  }

  /** O detalhe da categoria: a sinopse, o público, o índice proposto e o botão de criar. */
  async function detalheDaCategoria(categoria) {
    await dialog(`Começar “${categoria.nome}”`, (close) => {
      const fechar = h('button.btn', { type: 'button', onclick: () => close() }, 'Fechar');
      const criar = h(
        'button.btn.primary',
        {
          type: 'button',
          onclick: () => {
            close();
            criarLivroDe(categoria);
          },
        },
        'Criar este livro',
      );
      return [
        h('p.preto', {}, categoria.descricao),
        h(
          'p.meta',
          {},
          h('span', {}, `Para ${categoria.publico}`),
          categoria.privado && h('span.badge', { 'data-estado': 'privado' }, 'Privado'),
          categoria.ficcao && h('span.badge', { 'data-estado': 'ficcao' }, 'Ficção'),
        ),
        h('h3', {}, 'O que este livro leva dentro'),
        h(
          'ol.estrutura',
          {},
          categoria.estrutura.map((parte) =>
            h('li', {}, h('strong', {}, parte.titulo), ` — ${parte.proposito}`),
          ),
        ),
        h('div.actions', {}, criar, fechar),
      ];
    });
  }

  function criarLivroDe(categoria) {
    tela = { nome: 'assistente', categoria };
    pintar();
  }

  /**
   * A estante: cada livro é uma capa, como numa livraria. A cor vem da categoria
   * (`data-cat`, porque a política de segurança da app não deixa estilos em linha) e o
   * resto é tipografia — o título manda, a coleção e o autor assinam em baixo.
   */
  const NOME_DO_ESTADO = (estado) => ESTADOS_LIVRO[estado] || estado;

  /** A capa em si: cor da categoria, coleção, título, autor e o estado como fita. */
  function capaDoLivro(book, { abrir }) {
    return h(
      'button.capa',
      {
        type: 'button',
        'data-cat': book.categoria,
        onclick: abrir,
        'aria-label': `Abrir o livro “${book.titulo}”`,
        'data-estado': book.estado,
      },
      h('span.capa__colecao', {}, book.categoriaNome),
      h('span.capa__titulo', {}, book.titulo),
      h(
        'span.capa__pe',
        {},
        h('span.capa__autor', {}, perfil().fullName || 'O Livro Vivo'),
        h('span.capa__marca', {}, book.privado ? 'Privado' : 'O Livro Vivo'),
      ),
    );
  }

  function linhaLivro(book) {
    const abrir = async () => {
      try {
        await abrirLivro(book.id);
      } catch (error) {
        falha(error);
      }
    };
    const escritos = book.capitulos ? book.capitulos.escritos : 0;
    const total = book.capitulos ? book.capitulos.total : 0;
    return h(
      'li.estante-livro',
      {},
      capaDoLivro(book, { abrir }),
      h('span.estante-livro__tabua', { 'aria-hidden': 'true' }),
      h(
        'p.estante-livro__meta',
        {},
        h('span.badge', { 'data-estado': book.estado }, NOME_DO_ESTADO(book.estado)),
        h('span', {}, total ? `${escritos} de ${total} capítulos` : 'sem capítulos'),
      ),
      h(
        'div.estante-livro__acoes',
        {},
        button('Abrir', abrir, { kind: 'quiet' }),
        button('Apagar', () => apagar(book), {
          kind: 'danger',
          'aria-label': `Apagar o livro “${book.titulo}”`,
        }),
      ),
    );
  }

  function blocoBiblioteca() {
    return [
      pageHead(
        'Biblioteca',
        'Doze formas de contar a tua vida a partir do que já está no sistema: memórias, pessoas, bens e Vida Digital.',
      ),
      estado === 'sem-conta' && [
        h(
          'p',
          {},
          'A escrita de livros acontece no servidor, com a chave do Gemini. Liga a tua conta em “Os meus dados” para usar a Biblioteca.',
        ),
        linkButton('Ligar a conta em Os meus dados', 'dados', {}, 'primary'),
      ],
      estado === 'offline' &&
        h(
          'div.warning',
          {},
          h(
            'p',
            {},
            'Estás offline. Os livros são escritos no servidor: volta a ter ligação para os ver ou criar.',
          ),
        ),
      estado === 'erro' &&
        h(
          'div.warning',
          {},
          h('p', {}, erro),
          button('Tentar outra vez', carregar, { kind: 'quiet' }),
        ),
      estado === 'carregando' && h('p.meta', { role: 'status' }, 'A ler a biblioteca…'),
      estado === 'pronto' && [
        h(
          'div.actions.biblioteca-extra',
          {},
          button(
            'Criar um livro do zero',
            () => {
              tela = { nome: 'do-zero' };
              pintar();
            },
            { kind: 'primary' },
          ),
          button(
            'Trazer um livro já escrito',
            () => {
              tela = { nome: 'trazer' };
              pintar();
            },
            { kind: 'quiet' },
          ),
        ),
        livros.length > 0 && [
          h('h2', {}, 'Todos os livros'),
          h('div.estante', {}, h('ul.estante__prateleira', {}, livros.map(linhaLivro))),
        ],
        h('h2', {}, 'Categorias'),
        h(
          'p.hint',
          {},
          'Doze livros por escrever. Passa o cursor sobre a capa para ver o que conta cada um, ou abre-a para começar.',
        ),
        h(
          'div.estante.estante--categorias',
          {},
          h('ul.estante__prateleira', {}, categorias.map(capaCategoria)),
        ),
      ],
    ];
  }

  /** Livro do zero (§25): o formulário editorial manda no índice e nos capítulos. */
  function blocoDoZero() {
    const formulario = form(
      async (values) => {
        const fontes = values.fontes || [];
        const etapas = values.etapas || [];
        try {
          ocupado = 'A criar o livro e a propor o índice a partir do teu formulário…';
          pintar();
          const criado = await api().createBook({
            categoria: 'personalizado',
            titulo: String(values.titulo || '').trim(),
            publico: String(values.publico || '').trim(),
            paginas: Number(values.paginas),
            fontes,
            etapas,
            briefing: {
              tema: String(values.tema || '').trim(),
              publico: String(values.publico || '').trim(),
              tom: values.tom,
              formato: String(values.formato || '').trim(),
              incluir: String(values.incluir || '').trim(),
              excluir: String(values.excluir || '').trim(),
              nomes: String(values.nomes || '').trim(),
            },
          });
          const material = materialDoAcervo(ctx.repo, { fontes, etapas });
          const dados = await api().booksOutline(criado.book.id, { material });
          livro = dados.book;
          capitulos = dados.chapters;
          indicePrivado = [];
          aberto = null;
          album = albumVazio();
          tela = { nome: 'livro' };
          toast('Índice pronto. Revê os capítulos e escreve-os um a um.');
        } catch (error) {
          throw new Error(explicar(error));
        } finally {
          ocupado = '';
          pintar();
        }
      },
      { class: 'sheet', submit: 'Criar o livro e propor o índice', multi: ['fontes', 'etapas'] },
      field('Título do livro', {
        name: 'titulo',
        value: '',
        required: true,
        maxlength: 120,
        hint: 'Podes mudá-lo depois.',
      }),
      field('Sobre o que é', {
        name: 'tema',
        as: 'textarea',
        rows: 5,
        required: true,
        maxlength: 2000,
        hint: 'O que este livro conta, em duas ou três frases. É a partir daqui que a IA propõe os temas.',
      }),
      h(
        'div.columns',
        {},
        field('Para quem', {
          name: 'publico',
          value: '',
          required: true,
          maxlength: 120,
          hint: 'Ex.: os meus filhos, os colegas de profissão, eu daqui a dez anos.',
        }),
        field('Tom', {
          name: 'tom',
          as: 'select',
          options: TONS,
          value: 'afetuoso',
        }),
      ),
      field('Formato que tem em mente', {
        name: 'formato',
        value: '',
        maxlength: 160,
        hint: 'Opcional: memórias seguidas, cartas, ensaio, guia prático, contos…',
      }),
      field('Temas e coisas que têm de entrar', {
        name: 'incluir',
        as: 'textarea',
        rows: 4,
        maxlength: 2000,
        hint: 'Opcional: nomes, lugares, episódios, perguntas que queres responder.',
      }),
      field('O que não quer, ou não pode entrar', {
        name: 'excluir',
        as: 'textarea',
        rows: 3,
        maxlength: 2000,
        hint: 'Opcional: assuntos a evitar, pessoas a não nomear.',
      }),
      field('Nomes e pessoas a respeitar', {
        name: 'nomes',
        maxlength: 800,
        hint: 'Opcional: como se escrevem os nomes, para não saírem trocados.',
      }),
      field('Extensão', {
        as: 'select',
        name: 'paginas',
        options: PAGINAS.map((p) => [
          String(p),
          `${p} páginas — cerca de ${capitulosParaPaginas(p)} capítulos`,
        ]),
        value: '40',
      }),
      choices('Que material do acervo pode servir de base', {
        name: 'fontes',
        type: 'checkbox',
        options: [
          ['memorias', 'Memórias'],
          ['pessoas', 'Pessoas'],
          ['bens', 'Bens'],
          ['vida', 'Vida Digital'],
        ],
        selected: ['memorias', 'pessoas'],
      }),
      choices('Memórias de que etapas', {
        name: 'etapas',
        type: 'checkbox',
        options: ETAPAS.map((e) => [e.id, e.name]),
        selected: [],
      }),
      h(
        'p.hint',
        {},
        'O material do acervo vai ao servidor só para escrever e não fica lá guardado. O formulário fica com o livro, para os capítulos seguirem o mesmo briefing.',
      ),
    );
    return [
      pageHead(
        'Um livro do zero',
        'Fora das doze categorias: dizes o que queres e a IA propõe os temas e o índice.',
      ),
      ocupado && h('p.meta', { role: 'status' }, ocupado),
      formulario,
      button(
        'Voltar',
        () => {
          tela = { nome: 'biblioteca' };
          pintar();
        },
        { kind: 'quiet' },
      ),
    ];
  }

  /** Um livro que já estava escrito entra na biblioteca (§25.3). */
  function trazerLivro() {
    const ficheiro = field('Ficheiro do livro', {
      type: 'file',
      accept: '.txt,.md,.pdf,.docx,text/plain,text/markdown,application/pdf',
      hint: 'TXT, Markdown, PDF com texto ou DOCX. Até 12 MB.',
    });
    const titulo = field('Título do livro', {
      name: 'titulo',
      maxlength: 120,
      required: true,
      hint: 'Normalmente é o título que está no ficheiro.',
    });
    const formulario = form(
      async () => {
        const entrada = ficheiro.querySelector('input[type=file]');
        const nomeFicheiro = (entrada.files && entrada.files[0] && entrada.files[0].name) || '';
        if (!titulo.querySelector('input').value.trim()) {
          throw new Error('Escreve o título do livro.');
        }
        if (!entrada.files || !entrada.files[0]) throw new Error('Escolhe o ficheiro do livro.');
        const arquivo = entrada.files[0];
        const tipo = String(arquivo.type || '').toLowerCase();
        try {
          ocupado = 'A ler o livro…';
          pintar();
          let texto;
          if (tipo.startsWith('text/') || /\.(txt|md)$/i.test(nomeFicheiro)) {
            texto = await arquivo.text();
          } else {
            const { texto: lido } = await api().importExtract({
              base64: await base64DoFicheiro(arquivo),
              mimeType: tipo,
              nome: nomeFicheiro,
            });
            texto = lido;
          }
          ocupado = 'A dividir o livro em capítulos…';
          pintar();
          const criado = await api().booksImport({
            titulo: titulo.querySelector('input').value.trim(),
            texto,
          });
          toast(
            `«${criado.book.titulo}» entrou na biblioteca com ${criado.book.capitulos.total} capítulos.`,
          );
          tela = { nome: 'biblioteca' };
          await carregar();
        } catch (error) {
          throw new Error(explicar(error));
        } finally {
          ocupado = '';
          pintar();
        }
      },
      { class: 'sheet', submit: 'Trazer para a biblioteca' },
      titulo,
      ficheiro,
      h(
        'p.hint',
        {},
        'O livro entra como está, dividido pelos títulos do próprio texto (ou em partes, se não tiver títulos). Podes abrir cada capítulo e corrigir, exportar em PDF e ePub, e partilhar como os outros.',
      ),
    );
    return [
      pageHead(
        'Trazer um livro já escrito',
        'Um livro teu, escrito antes, entra na biblioteca pessoal.',
      ),
      ocupado && h('p.meta', { role: 'status' }, ocupado),
      formulario,
      button(
        'Voltar',
        () => {
          tela = { nome: 'biblioteca' };
          pintar();
        },
        { kind: 'quiet' },
      ),
    ];
  }

  function blocoAssistente(categoria) {
    const tituloSugerido = `${categoria.nome} — ${perfil().fullName || ''}`.trim();
    const comAlbum = categoria.id === CATEGORIA_ALBUM;
    const disponiveis = comAlbum ? escolherNoAcervo() : [];
    const formulario = form(
      async (values) => {
        const fontes = values.fontes || [];
        const etapas = values.etapas || [];
        if (!fontes.length) throw new Error('Escolhe pelo menos uma fonte.');
        try {
          ocupado = 'A criar o livro e a escrever o índice… pode levar até um minuto.';
          pintar();
          const criado = await api().createBook({
            categoria: categoria.id,
            titulo: String(values.titulo || '').trim(),
            publico: String(values.publico || '').trim(),
            paginas: Number(values.paginas),
            fontes,
            etapas,
          });
          const material = materialDoAcervo(ctx.repo, { fontes, etapas });
          const dados = await api().booksOutline(criado.book.id, { material });
          livro = dados.book;
          capitulos = dados.chapters;
          indicePrivado = livro.privado
            ? dados.chapters.map((c) => ({ numero: c.numero, titulo: c.titulo, resumo: c.resumo }))
            : [];
          aberto = null;
          if (comAlbum) {
            album = escolherFotos(albumVazio(), disponiveis, values.fotos || []);
            await guardarAlbum();
          }
          tela = { nome: 'livro' };
          toast(
            comAlbum && album.fotos.length
              ? 'Índice pronto. Associa as fotografias aos capítulos.'
              : 'Índice pronto. Escreve os capítulos um a um.',
          );
        } catch (error) {
          throw new Error(explicar(error));
        } finally {
          ocupado = '';
          pintar();
        }
      },
      {
        class: 'sheet',
        submit: 'Criar e escrever o índice',
        multi: comAlbum ? ['fontes', 'etapas', 'fotos'] : ['fontes', 'etapas'],
      },
      field('Título do livro', {
        name: 'titulo',
        value: tituloSugerido,
        required: true,
        maxlength: 120,
      }),
      field('Público', {
        name: 'publico',
        value: categoria.publico,
        required: true,
        maxlength: 120,
      }),
      field('Extensão', {
        as: 'select',
        name: 'paginas',
        options: PAGINAS.map((p) => [
          String(p),
          `${p} páginas — cerca de ${capitulosParaPaginas(p)} capítulos`,
        ]),
        value: '40',
        hint: 'O número de capítulos vem daqui; o máximo é 25.',
      }),
      choices('Que fontes usar', {
        name: 'fontes',
        type: 'checkbox',
        options: categoria.fontes.map((f) => [f.id, f.nome]),
        selected: categoria.fontes.map((f) => f.id),
      }),
      choices('Memórias de que etapas', {
        name: 'etapas',
        type: 'checkbox',
        options: ETAPAS.map((e) => [e.id, e.name]),
        selected: [],
      }),
      h(
        'p.hint',
        {},
        'Sem etapas escolhidas entram todas as memórias. O material vai ao servidor só para escrever: não fica lá guardado.',
      ),
      comAlbum && escolhaDeFotos(disponiveis, []),
    );
    return [
      pageHead(categoria.nome, categoria.descricao),
      h(
        'p.meta',
        {},
        h('span', {}, `Público sugerido: ${categoria.publico}`),
        categoria.privado && h('span', {}, 'livro privado: o texto fica selado no dispositivo'),
        categoria.ficcao && h('span', {}, 'ficção assumida: os contos são marcados como invenção'),
      ),
      formulario,
      button(
        'Voltar',
        () => {
          tela = { nome: 'biblioteca' };
          pintar();
        },
        { kind: 'quiet' },
      ),
    ];
  }

  const nomeDoCapitulo = (capitulo) =>
    capitulo.titulo || tituloEmMemoria(capitulo.numero) || `Capítulo ${capitulo.numero}`;

  function linhaCapitulo(capitulo) {
    const temTexto = Boolean(capitulo.temTexto || (aberto && aberto.numero === capitulo.numero));
    const fotos = ehAlbum() ? fotosDoCapitulo(album, capitulo.numero).length : 0;
    return h(
      'li.capitulo-linha',
      ehAlbum()
        ? {
            ondragover: (event) => event.preventDefault(),
            ondrop: (event) => {
              event.preventDefault();
              const imageId = event.dataTransfer && event.dataTransfer.getData('text/plain');
              if (imageId) juntarAoCapítulo(imageId, capitulo.numero);
            },
          }
        : {},
      h(
        'div',
        {},
        h('h3', {}, `${capitulo.numero}. ${nomeDoCapitulo(capitulo)}`),
        capitulo.resumo && h('p.meta', {}, capitulo.resumo),
        h(
          'p.meta',
          {},
          h(
            'span.badge',
            { 'data-estado': capitulo.estado },
            ESTADOS_CAPITULO[capitulo.estado] || capitulo.estado,
          ),
          capitulo.palavras
            ? h('span', {}, `${capitulo.palavras} palavras`)
            : h('span', {}, 'por escrever'),
          ehAlbum() && h('span', {}, `${fotos}/${MAX_FOTOS_CAPITULO} fotografias`),
          livro.privado && capitulo.cifrado && h('span', {}, 'selado'),
        ),
      ),
      h(
        'div.actions',
        {},
        button(temTexto ? 'Abrir' : 'Escrever', () => abrirCapitulo(capitulo.numero), {
          kind: 'quiet',
        }),
        !livro.privado && temTexto && capitulo.estado !== 'aprovado'
          ? button('Aprovar', () => aprovarCapitulo(capitulo.numero), { kind: 'quiet' })
          : null,
      ),
    );
  }

  function blocoLivro() {
    const memorias = memoriaDoAlbum();
    const fotografiasDaFolha = (numero) =>
      fotosDoCapitulo(album, numero).map((foto) =>
        storedImage(ctx, foto.imageId, legendaEmUso(foto, memorias), {
          className: 'plate',
          legenda: legendaEmUso(foto, memorias),
          nota: 'Fotografia já não disponível.',
        }),
      );
    const folha = h(
      'article.book',
      {},
      h(
        'header.cover',
        {},
        h('p', {}, 'O Livro Vivo de'),
        h('h1', {}, livro.titulo),
        h('p', {}, livro.categoriaNome),
        h('p', {}, livro.publico),
      ),
      livro.ficcao &&
        h(
          'p.meta',
          {},
          'Este livro é ficção inspirada em factos reais: personagens e diálogos são inventados.',
        ),
      capitulos
        .filter((c) => c.texto && String(c.texto).trim())
        .map((c) =>
          h(
            'section.chapter',
            {},
            h(
              'header',
              {},
              h('p.numeral', { 'aria-hidden': 'true' }, String(c.numero)),
              h('h2', {}, nomeDoCapitulo(c)),
            ),
            ehAlbum() && fotografiasDaFolha(c.numero),
            paragraphs(c.texto),
          ),
        ),
    );
    const escritos = capitulos.filter((c) => c.temTexto).length;
    return [
      pageHead(livro.titulo, `${livro.categoriaNome} · ${livro.publico}`),
      h(
        'div.no-print',
        {},
        h(
          'p.meta',
          {},
          h(
            'span.badge',
            { 'data-estado': livro.estado },
            ESTADOS_LIVRO[livro.estado] || livro.estado,
          ),
          h('span', {}, `${escritos} de ${capitulos.length} capítulos escritos`),
          livro.privado && h('span', {}, 'livro privado: o texto fica selado no dispositivo'),
          livro.aprovadoEm && h('span', {}, `aprovado a ${formatDateTime(livro.aprovadoEm)}`),
        ),
        ocupado && h('p.meta', { role: 'status' }, ocupado),
        capitulos.length
          ? h('ol.records.capitulos', {}, capitulos.map(linhaCapitulo))
          : h(
              'div.empty',
              {},
              h('p', {}, 'Este livro ainda não tem índice. Propõe um a partir do acervo.'),
              button('Escrever o índice', refazerIndice, { kind: 'primary' }),
            ),
        ehAlbum() && painelDoAlbum(),
        h(
          'div.actions',
          {},
          livro.estado !== 'aprovado' &&
            capitulos.length > 0 &&
            escritos === capitulos.length &&
            button('Aprovar o livro', aprovarLivro, { kind: 'primary' }),
          livro.estado !== 'aprovado' &&
            !escritos &&
            button('Refazer índice', refazerIndice, { kind: 'quiet' }),
          button('Imprimir', () => window.print(), { kind: 'quiet' }),
          button('Descarregar PDF', exportarPdf, { kind: 'quiet' }),
          button('Descarregar ePub', exportarEpub, { kind: 'quiet' }),
          button('Guardar em ficheiro', guardarFicheiro, { kind: 'quiet' }),
          button('Apagar livro', () => apagar(livro), { kind: 'danger' }),
        ),
        livro.privado &&
          h(
            'p.hint',
            {},
            'Num livro privado os capítulos selados não entram na impressão nem no ficheiro até os abrires com a palavra-passe.',
          ),
        button(
          'Voltar à biblioteca',
          () => {
            tela = { nome: 'biblioteca' };
            pintar();
            carregar();
          },
          { kind: 'quiet' },
        ),
      ),
      folha,
    ];
  }

  function blocoCapitulo(numero) {
    const capitulo = capitulos.find((c) => c.numero === numero) || { numero, estado: 'vazio' };
    // Num livro trazido o texto é do autor: a casa não escreve nem reescreve (§25.3).
    const trazido = livro.categoria === 'importado';
    const destaVez = aberto && aberto.numero === numero ? aberto : null;
    const texto = destaVez ? destaVez.texto : livro.privado ? '' : capitulo.texto || '';
    const conta = h('p.meta', { role: 'status' });
    const campo = h('textarea', {
      name: 'texto',
      rows: 18,
      value: texto,
      'aria-label': 'Texto do capítulo',
      oninput: () => {
        const total = contarPalavras(campo.value);
        conta.textContent = `${total} palavras${total > MAX_PALAVRAS ? ` — acima do limite de ${MAX_PALAVRAS}` : ''}`;
      },
    });
    conta.textContent = `${contarPalavras(texto)} palavras`;
    const selado = livro.privado && capitulo.temTexto && !destaVez;
    // O que o autor escreveu para melhorar e a versão melhorada por guardar.
    const instrucaoDeMelhoria = field('O que queres melhorar?', {
      name: 'instrucao',
      value: pedidoMelhoria,
      maxlength: MAX_INSTRUCAO,
      placeholder: 'Ex.: conta a chegada em tom de conversa, ou junta estes factos…',
      hint: `Até ${MAX_INSTRUCAO} caracteres. A IA reescreve a partir do texto do editor; sem pedido, diz só o que falta.`,
      oninput: (event) => {
        pedidoMelhoria = event.target.value;
      },
    });
    const melhorado = Boolean(antesDaMelhoria && antesDaMelhoria.numero === numero);

    return [
      pageHead(`Capítulo ${numero}`, nomeDoCapitulo(capitulo)),
      h(
        'p.meta',
        {},
        h(
          'span.badge',
          { 'data-estado': capitulo.estado },
          ESTADOS_CAPITULO[capitulo.estado] || capitulo.estado,
        ),
        capitulo.palavras ? h('span', {}, `${capitulo.palavras} palavras`) : null,
        capitulo.truncado && h('span', {}, 'cortado no limite de 2500 palavras'),
      ),
      h(
        'div.editor-capítulo',
        {},
        capitulo.resumo && h('p.hint', {}, capitulo.resumo),
        selado
          ? h(
              'div.warning',
              {},
              h(
                'p',
                {},
                'Este capítulo está selado. Abre-o com a palavra-passe para o ler ou corrigir.',
              ),
            )
          : campo,
        conta,
        melhorado &&
          h(
            'div.warning',
            {},
            h(
              'p',
              {},
              'Esta versão melhorada ainda não está guardada. Guarda para a manter; descarta para voltares ao texto de antes.',
            ),
          ),
        !selado && instrucaoDeMelhoria,
        h(
          'div.actions',
          {},
          !trazido &&
            !selado &&
            !destaVez &&
            capitulo.estado === 'vazio' &&
            button('Gerar', () => gerarCapitulo(numero), { kind: 'primary' }),
          !trazido &&
            !selado &&
            capitulo.estado !== 'vazio' &&
            button('Regenerar', () => gerarCapitulo(numero), { kind: 'quiet' }),
          !trazido &&
            !selado &&
            button(
              'Melhorar',
              () =>
                melhorarCapitulo(
                  numero,
                  instrucaoDeMelhoria.querySelector('input').value,
                  campo.value,
                ),
              { kind: 'quiet' },
            ),
          livro.privado &&
            selado &&
            button('Abrir com a palavra-passe', () => abrirCapitulo(numero)),
          !selado &&
            button(
              livro.privado ? 'Selar e guardar' : 'Guardar',
              async () => {
                try {
                  await guardarCapitulo(numero, campo.value);
                  pintar();
                } catch (error) {
                  toast(explicar(error), 'error');
                }
              },
              { kind: 'primary' },
            ),
          melhorado &&
            button(
              'Descartar',
              () => {
                aberto = antesDaMelhoria.aberto;
                antesDaMelhoria = null;
                pintar();
              },
              { kind: 'quiet' },
            ),
          !livro.privado &&
            !selado &&
            button('Aprovar capítulo', () => aprovarCapitulo(numero), { kind: 'quiet' }),
        ),
      ),
      ehAlbum() && pranchasDoCapitulo(numero),
      h(
        'p.hint',
        {},
        livro.privado
          ? 'Ao selar, o capítulo sai do dispositivo cifrado: o servidor guarda a cifra e a contagem de palavras, nunca o texto.'
          : 'O que escreveres ou gerares fica no servidor. A tua edição é sempre a final.',
      ),
      button(
        'Voltar ao índice',
        () => {
          tela = { nome: 'livro' };
          pintar();
        },
        { kind: 'quiet' },
      ),
    ];
  }

  function conteudo() {
    if (estado === 'sem-conta' && tela.nome === 'biblioteca') return blocoBiblioteca();
    if (tela.nome === 'do-zero') return blocoDoZero();
    if (tela.nome === 'trazer') return trazerLivro();
    if (tela.nome === 'assistente') return blocoAssistente(tela.categoria);
    if (tela.nome === 'livro' && livro) return blocoLivro();
    if (tela.nome === 'capitulo' && livro) return blocoCapitulo(tela.numero);
    return blocoBiblioteca();
  }

  const corpo = h('div');
  function pintar() {
    corpo.replaceChildren(...[conteudo()].flat(Infinity).filter(Boolean));
  }

  carregar();

  return h(
    'section.biblioteca',
    {},
    corpo,
    h(
      'aside.honesty',
      {},
      h(
        'p',
        {},
        'Os factos vêm só do que está no sistema. O que for inventado leva a marca [ficção], e os livros da categoria de ficção dizem-no na capa. Nenhum livro é publicado sem a tua revisão: rascunho, edição e aprovação são passos teus.',
      ),
    ),
  );
}

/** Ficheiro → base64, sem o prefixo `data:` que o browser acrescenta. */
function base64DoFicheiro(ficheiro) {
  return new Promise((resolve, reject) => {
    const leitor = new FileReader();
    leitor.onload = () => resolve(String(leitor.result || '').replace(/^data:[^,]*,/, ''));
    leitor.onerror = () => reject(new Error('Não consegui ler este ficheiro.'));
    leitor.readAsDataURL(ficheiro);
  });
}
