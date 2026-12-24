import { describe, it, expect } from 'vitest';
import {
  buildContext,
  countVerdicts,
  factsFromText,
  factsToText,
  filterFindings,
  findingFromServer,
  groupFindings,
  memoryFromSource,
  searchFromServer,
  searchReadiness,
  sourceFromServer,
  sourceTypeLabel,
} from '../../src/core/vida.js';
import { COLLECTIONS, cleanRecord, cleanSnapshot, emptySnapshot } from '../../src/core/schema.js';

const finding = (over = {}) => ({
  id: 'vf_1',
  searchId: 'vs_1',
  tipo: 'perfil',
  titulo: 'Ana Silva',
  url: 'https://exemplo.ao/ana',
  fonte: 'Exemplo',
  dominio: 'exemplo.ao',
  dataPublicacao: '',
  resumo: '',
  imagemUrl: '',
  veredicto: '',
  marcadoEm: '',
  ...over,
});

describe('vida digital — achados do servidor', () => {
  it('converte e limpa o que vem da API', () => {
    const out = findingFromServer({
      id: 'vf_9',
      searchId: 'vs_1',
      tipo: 'noticia',
      titulo: 'Notícia',
      url: 'https://jornal.ao/a',
      fonte: 'Jornal',
      dominio: 'jornal.ao',
      dataPublicacao: '2025-03-04T10:00:00.000Z',
      resumo: 'Resumo.',
      imagemUrl: 'data:image/png;base64,AAAA',
      veredicto: 'talvez',
      marcadoEm: null,
    });
    expect(out).toMatchObject({
      id: 'vf_9',
      tipo: 'noticia',
      veredicto: '',
      marcadoEm: '',
      imagemUrl: '',
    });
  });

  it('recusa miniaturas que não são http(s) e tipos desconhecidos', () => {
    expect(
      findingFromServer({ tipo: 'inventado', imagemUrl: 'javascript:alert(1)' }),
    ).toMatchObject({
      tipo: 'publicacao',
      imagemUrl: '',
    });
    expect(findingFromServer({ imagemUrl: 'https://cdn.ao/ana.jpg' }).imagemUrl).toBe(
      'https://cdn.ao/ana.jpg',
    );
  });

  it('dá valores seguros a uma pesquisa incompleta', () => {
    const s = searchFromServer({});
    expect(s.status).toBe('pronta');
    expect(s.fullName).toBe('');
    expect(s.context).toBe('');
    expect(s.createdAt).toBeTruthy();
  });
});

describe('vida digital — contagens, filtros e grupos', () => {
  const all = [
    finding({ id: 'a', tipo: 'imagem', titulo: 'Foto' }),
    finding({ id: 'b', tipo: 'perfil', titulo: 'Perfil A', veredicto: 'verdadeiro' }),
    finding({ id: 'c', tipo: 'noticia', titulo: 'Notícia velha', dataPublicacao: '2020-01-01' }),
    finding({ id: 'd', tipo: 'noticia', titulo: 'Notícia nova', dataPublicacao: '2025-01-01' }),
    finding({ id: 'e', tipo: 'publicacao', titulo: 'Falsa', veredicto: 'falso' }),
  ];

  it('conta por veredicto', () => {
    expect(countVerdicts(all)).toEqual({
      total: 5,
      porMarcar: 3,
      verdadeiro: 1,
      especulacao: 0,
      falso: 1,
    });
  });

  it('filtra por veredicto e por marcar', () => {
    expect(filterFindings(all, 'verdadeiro').map((f) => f.id)).toEqual(['b']);
    expect(filterFindings(all, 'porMarcar').map((f) => f.id)).toEqual(['a', 'c', 'd']);
    expect(filterFindings(all, 'todos')).toHaveLength(5);
  });

  it('agrupa pela ordem do contrato, com a data mais recente primeiro', () => {
    const groups = groupFindings(all);
    expect(groups.map((g) => g.id)).toEqual(['perfil', 'noticia', 'publicacao', 'imagem']);
    expect(groups.find((g) => g.id === 'noticia').items.map((f) => f.id)).toEqual(['d', 'c']);
  });

  it('não mostra grupos vazios nem acha nada que não exista', () => {
    const groups = groupFindings(all, 'verdadeiro');
    expect(groups).toHaveLength(1);
    expect(groups[0].id).toBe('perfil');
    expect(groupFindings([])).toEqual([]);
  });
});

describe('vida digital — quando se pode pesquisar', () => {
  it('exige conta e ligação', () => {
    expect(searchReadiness({ hasApi: false, online: true }).reason).toBe('sem-conta');
    expect(searchReadiness({ hasApi: true, online: false }).reason).toBe('offline');
    expect(searchReadiness({ hasApi: true, online: true })).toEqual({ ok: true, reason: '' });
  });

  it('junta o contexto do formulário sem inventar', () => {
    expect(buildContext({ birth: '1970-01-01', city: ' Luanda ', job: '' })).toBe(
      'nascimento 1970-01-01, Luanda',
    );
    expect(buildContext({})).toBe('');
    expect(buildContext({ city: 'x'.repeat(400) }).length).toBe(300);
  });
});

describe('vida digital — guardado e sincronização', () => {
  it('as coleções novas entram no snapshot e validam-se', () => {
    expect(COLLECTIONS).toContain('vidaSearches');
    expect(COLLECTIONS).toContain('vidaFindings');
    const snapshot = emptySnapshot();
    expect(snapshot.vidaSearches).toEqual([]);
    expect(snapshot.vidaFindings).toEqual([]);
  });

  it('aceita um achado completo e normaliza o que não conhece', () => {
    const record = { ...finding(), updatedAt: '2026-12-24T21:00:00.000Z' };
    expect(cleanRecord('vidaFindings', record).veredicto).toBe('');
    // Um valor inventado não entra: fica por marcar, em vez de partir o snapshot.
    expect(cleanRecord('vidaFindings', { ...record, veredicto: 'talvez' }).veredicto).toBe('');
    expect(cleanRecord('vidaFindings', { ...record, tipo: 'outro' }).tipo).toBe('publicacao');
    expect(() => cleanRecord('vidaFindings', { ...record, url: '' })).toThrow('Registo inválido');
  });

  it('limpa um snapshot com as coleções novas', () => {
    const clean = cleanSnapshot({
      schemaVersion: 2,
      ...emptySnapshot(),
      vidaSearches: [
        {
          id: 'vs_1',
          fullName: 'Ana Silva',
          context: '',
          status: 'pronta',
          summary: '',
          createdAt: '2026-12-24T21:00:00.000Z',
          updatedAt: '2026-12-24T21:00:00.000Z',
        },
      ],
      vidaFindings: [{ ...finding(), updatedAt: '2026-12-24T21:00:00.000Z' }],
    });
    expect(clean.vidaSearches).toHaveLength(1);
    expect(clean.vidaFindings[0].searchId).toBe('vs_1');
  });
});

describe('vida digital — fontes próprias', () => {
  const rawSource = (over = {}) => ({
    id: 'vsr_1',
    tipo: 'artigo',
    titulo: 'O primeiro artigo',
    url: 'https://revista.ao/ana',
    nome: '',
    mime: '',
    estado: 'proposta',
    etapa: 'juventude',
    narrativa: 'Publiquei o primeiro artigo em 2019 e guardei o recorte.',
    factos: { datas: ['2019-05-01'], pessoas: ['Ana Silva'], lugares: ['Luanda'], temas: [] },
    caracteres: 420,
    criadaEm: '2026-12-24T21:00:00.000Z',
    ...over,
  });

  it('normaliza a fonte e nunca deixa passar endereços ou valores inventados', () => {
    const s = sourceFromServer(
      rawSource({
        url: 'javascript:alert(1)',
        tipo: 'inventado',
        estado: 'talvez',
        etapa: 'outra',
      }),
    );
    expect(s).toMatchObject({ tipo: 'artigo', estado: 'proposta', etapa: 'adulto', url: '' });
    expect(sourceFromServer(rawSource()).url).toBe('https://revista.ao/ana');
    expect(sourceFromServer({}).titulo).toBe('Sem título');
  });

  it('limpa e deduplica os factos', () => {
    const s = sourceFromServer(
      rawSource({
        factos: {
          datas: ['2019', ' 2019 ', ''],
          pessoas: ['Ana', 'ana', 'Tio Zé'],
          lugares: 'Luanda',
          temas: [null, 7],
        },
      }),
    );
    expect(s.factos.datas).toEqual(['2019']);
    expect(s.factos.pessoas).toEqual(['Ana', 'Tio Zé']);
    expect(s.factos.lugares).toEqual([]);
    expect(s.factos.temas).toEqual(['7']);
  });

  it('converte listas de factos para o campo de texto e de volta', () => {
    expect(factsToText(['Ana Silva', 'Tio Zé'])).toBe('Ana Silva, Tio Zé');
    expect(factsFromText('Ana Silva, Tio Zé, , Ana Silva')).toEqual(['Ana Silva', 'Tio Zé']);
    expect(factsFromText('')).toEqual([]);
  });

  it('cria a memória com id derivado da fonte e a fonte no campo certo', () => {
    const memory = memoryFromSource(sourceFromServer(rawSource()));
    expect(memory).toMatchObject({
      id: 'm_vsr_1',
      stage: 'juventude',
      title: 'O primeiro artigo',
      people: 'Ana Silva',
      place: 'Luanda',
      source: 'https://revista.ao/ana',
    });
    expect(memory.date.startsWith('2019-05-01')).toBe(true);
    expect(memory.emotions).toEqual([]);
    // Duas aprovações da mesma fonte não duplicam: o id é o mesmo.
    expect(memoryFromSource(sourceFromServer(rawSource())).id).toBe(memory.id);
  });

  it('sem data nos factos usa a data da fonte, e sem URL usa o nome do documento', () => {
    const memory = memoryFromSource(
      sourceFromServer(
        rawSource({
          factos: { datas: ['sem data'], pessoas: [], lugares: [], temas: [] },
          url: '',
          nome: 'memorias.pdf',
        }),
      ),
    );
    expect(memory.date).toBe('2026-12-24T21:00:00.000Z');
    expect(memory.source).toBe('memorias.pdf');
  });

  it('dá um nome legível a cada tipo de fonte', () => {
    expect(sourceTypeLabel('perfil')).toBe('Perfil social');
    expect(sourceTypeLabel('documento')).toBe('Documento');
    expect(sourceTypeLabel('outro')).toBe('Fonte');
  });
});
