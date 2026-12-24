/** Dados de exemplo partilhados pelos testes. */

export const XSS = '<img src=x onerror="window.__xss=1">';

/** Estado completo da v1, com áudio e ethical will. */
export const V1 = {
  profile: {
    fullName: 'Ana Sebastião',
    birthDate: '1958-03-12',
    age: 68,
    maritalStatus: 'Casado(a)',
    zodiac: 'Peixes',
    zodiacSymbol: '♓',
    zodiacEnabled: true,
    // SHA-256('00ff' + 'segredo')
    passwordSalt: '00ff',
    passwordHash: '',
    createdAt: '2026-10-01T10:00:00.000Z',
  },
  memories: [
    {
      id: 'm_1',
      stage: 'infantil',
      title: 'A bicicleta azul',
      narrative: 'O meu pai trouxe-a de Benguela.\nCaí logo no primeiro dia.',
      people: 'pai',
      place: 'Lobito',
      bens: 'primeira bicicleta',
      emotions: ['alegria', 'medo'],
      date: '2026-10-02T10:00:00.000Z',
    },
    {
      id: 'm_2',
      stage: 'adulto',
      title: 'O nascimento da Luísa',
      narrative: 'Chovia muito.',
      people: 'Luísa',
      place: 'Luanda',
      bens: '',
      emotions: ['amor'],
      date: '2026-10-03T10:00:00.000Z',
      source: 'colaboracao',
      collaboratorId: 'c_1',
    },
  ],
  audio: [
    {
      id: 'a_1',
      title: 'Canção',
      date: '2026-10-04T10:00:00.000Z',
      duration: 12.5,
      mimeType: 'audio/webm',
    },
  ],
  collaborators: [
    {
      id: 'c_1',
      name: 'Paulo',
      relation: 'irmão',
      scope: 'infantil',
      createdAt: '2026-10-01T11:00:00.000Z',
      contributions: [
        {
          id: 'ct_1',
          title: 'O quintal',
          narrative: 'Havia uma mangueira.',
          people: '',
          period: '1965',
          stage: 'infantil',
          date: '2026-10-01T12:00:00.000Z',
          status: 'pending',
          submittedAt: '2026-10-01T12:00:00.000Z',
        },
      ],
    },
  ],
  ethicalWill: {
    content: 'Sejam bons uns para os outros.',
    recipient: 'Luísa',
    openDate: '2030-01-01',
    sealedAt: '2026-10-05T10:00:00.000Z',
    sealedBy: 'Ana Sebastião',
  },
  licensing: null,
  activeCollaboratorId: null,
  vidaData: { name: 'Ana Sebastião', birth: '1958-03-12', marital: 'Casado(a)' },
  vidaPlan: {
    name: 'Ana Sebastião',
    birth: '1958-03-12',
    marital: 'Casado(a)',
    generatedAt: '2026-10-06T10:00:00.000Z',
    blocks: [{ id: 'redes', status: 'verdadeiro', validatedAt: '2026-10-06T11:00:00.000Z' }],
  },
  people: [
    {
      id: 'p_1',
      name: 'Luísa',
      relation: 'filha',
      status: 'vivo',
      birth_date: '1990-05-05',
      death_date: '',
      notes: 'A mais velha.',
      createdAt: '2026-10-01T10:00:00.000Z',
    },
  ],
  bens: [
    {
      id: 'b_1',
      label: 'primeira bicicleta',
      category: 'outros',
      acquisition_date: '1966-01-01',
      value_est: 500,
      description: 'Azul.',
      is_first: true,
      is_peak: false,
      status: 'descartado',
      createdAt: '2026-10-01T10:00:00.000Z',
    },
  ],
};
export const V1_NOTES = ['Recorte do jornal de 1975'];

/** Uma memória válida. */
export const memory = (id, extra = {}) => ({
  id,
  stage: 'infantil',
  title: `Título ${id}`,
  narrative: 'Texto',
  people: '',
  place: '',
  bens: '',
  emotions: [],
  date: '2026-11-01T10:00:00.000Z',
  updatedAt: '2026-11-01T10:00:00.000Z',
  ...extra,
});
