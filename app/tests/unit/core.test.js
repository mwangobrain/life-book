import { describe, it, expect } from 'vitest';
import { ROUTES, QUESTIONS, STAGES } from '../../src/core/constants.js';
import {
  normalize,
  splitList,
  mentions,
  excerpt,
  joinList,
  searchMemories,
} from '../../src/core/text.js';
import {
  parseDay,
  ageAt,
  stageForAge,
  zodiacFor,
  formatDuration,
  today,
} from '../../src/core/dates.js';
import {
  createMemory,
  stageScores,
  emotionCounts,
  emotionalBiography,
  linkedMemoriesForPerson,
} from '../../src/core/memories.js';
import { smoothPath, layoutChart } from '../../src/core/chart.js';
import {
  buildBookSections,
  buildExtraBookSections,
  buildWebSections,
} from '../../src/core/book.js';
import { addContribution, decideContribution, allowedStages } from '../../src/core/collab.js';
import { codeType, generateDemoCode, licenceState } from '../../src/core/licence.js';
import { adjustPixels, cropBox, fitWithin } from '../../src/core/image.js';
import { composeScene, seededRandom } from '../../src/core/illustration.js';
import { parseHash, hashFor } from '../../src/core/router.js';
import { createVidaPlan, setBlockStatus, compareWithProfile } from '../../src/core/vida.js';
import { memory } from '../helpers/fixtures.js';

const NOW = new Date(2026, 11, 22, 12);

describe('rotas', () => {
  it('tem as 14 rotas da especificação', () => {
    const spec =
      'inicio linha-do-tempo pergunta mapa livro busca ethical-will colaboracao audio vida-digital estudio licenca pessoas bens';
    expect(ROUTES.map((r) => r.id)).toEqual(expect.arrayContaining(spec.split(' ')));
  });
  it('lê parâmetros e recusa rotas desconhecidas', () => {
    expect(parseHash('#busca?q=mar').params.get('q')).toBe('mar');
    expect(parseHash('#nada').route).toBe('inicio');
    expect(parseHash('').route).toBe('inicio');
    expect(hashFor('busca', { q: 'a&b' })).toBe('#busca?q=a%26b');
  });
  it('tem perguntas para todas as etapas', () => {
    STAGES.forEach((s) => expect(QUESTIONS[s.id].length).toBeGreaterThan(4));
  });
});

describe('texto e busca', () => {
  it('normaliza, separa e resume', () => {
    expect(normalize('  Avó   JOÃO ')).toBe('avo joao');
    expect(splitList('mãe, pai;tia\n')).toEqual(['mãe', 'pai', 'tia']);
    expect(joinList(['a', 'b', 'c'])).toBe('a, b e c');
    expect(excerpt('uma frase comprida demais', 12)).toBe('uma frase…');
  });
  it('liga nomes por palavra inteira', () => {
    expect(mentions('mãe, Ana', 'ana')).toBe(true);
    expect(mentions('Mariana', 'Ana')).toBe(false);
    expect(mentions('fui com o Zé (tio)', 'Zé (tio)')).toBe(true);
    expect(
      linkedMemoriesForPerson([memory('1', { people: 'João, Rui' })], { name: 'Joao' }),
    ).toHaveLength(1);
  });
  it('procura em todos os campos, sem acentos, com todas as palavras', () => {
    const all = [
      memory('1', { title: 'Praia', place: 'Lobito', emotions: ['gratidao'] }),
      memory('2', { bens: 'bicicleta', stage: 'maturidade' }),
    ];
    const ids = (q) => searchMemories(all, q).map((m) => m.id);
    expect(ids('praia lobito')).toEqual(['1']);
    expect(ids('gratidão')).toEqual(['1']);
    expect(ids('BICICLETA')).toEqual(['2']);
    expect(ids('maturidade')).toEqual(['2']);
    expect(ids('praia bicicleta')).toEqual([]);
    expect(ids('  ')).toEqual([]);
  });
});

describe('datas', () => {
  it('calcula a idade antes, no e depois do aniversário', () => {
    expect(ageAt('2000-12-23', NOW)).toBe(25);
    expect(ageAt('2000-12-22', NOW)).toBe(26);
    expect(ageAt('2030-01-01', NOW)).toBe(null);
    expect(ageAt('2000-02-31', NOW)).toBe(null);
    expect(parseDay('0099-01-01').getFullYear()).toBe(99);
    expect(today(NOW)).toBe('2026-12-22');
  });
  it('escolhe a etapa e o signo nos limites', () => {
    expect([0, 11, 12, 17, 18, 29, 30, 59, 60].map((a) => stageForAge(a).id)).toEqual([
      'infantil',
      'infantil',
      'adolescente',
      'adolescente',
      'juventude',
      'juventude',
      'adulto',
      'adulto',
      'maturidade',
    ]);
    expect(zodiacFor('1990-12-21').name).toBe('Sagitário');
    expect(zodiacFor('1990-12-22').name).toBe('Capricórnio');
    expect(zodiacFor('1990-01-19').name).toBe('Capricórnio');
    expect(zodiacFor('1990-03-21').name).toBe('Carneiro');
  });
  it('formata durações', () => {
    expect(formatDuration(65)).toBe('1:05');
    expect(formatDuration(Infinity)).toBe('0:00');
  });
});

describe('memórias e mapa', () => {
  it('limpa e valida', () => {
    const m = createMemory(
      { stage: 'adulto', title: ' A ', narrative: 'b', emotions: ['alegria', 'alegria', 'x'] },
      NOW,
    );
    expect(m).toMatchObject({ title: 'A', emotions: ['alegria'], date: NOW.toISOString() });
    expect(() => createMemory({ stage: 'adulto', title: ' ', narrative: 'b' })).toThrow('título');
    expect(() => createMemory({ stage: 'x', title: 'a', narrative: 'b' })).toThrow('Etapa');
  });
  it('não inventa valores para etapas sem emoções', () => {
    const scores = stageScores([
      memory('1', { emotions: ['alegria'] }),
      memory('2', { stage: 'adulto', emotions: ['tristeza'] }),
      memory('3', { stage: 'juventude' }),
    ]);
    expect(scores.map((s) => s.score)).toEqual([1, null, null, -0.9, null]);
    expect(emotionalBiography([])).toEqual([]);
    expect(emotionalBiography([memory('1', { emotions: ['amor'] })])[0]).toContain('amor');
    expect(emotionCounts([memory('1', { emotions: ['amor'] })])[0].count).toBe(1);
  });
  it('a curva passa pelos pontos e não sai da área', () => {
    const d = smoothPath(
      [
        { x: 0, y: 0 },
        { x: 10, y: 100 },
        { x: 20, y: 0 },
      ],
      0,
      100,
    );
    expect(d).toMatch(/^M 0 0 C .* 10 100 C .* 20 0$/);
    expect(smoothPath([])).toBe('');
    const box = { width: 100, height: 100, left: 0, right: 0, top: 0, bottom: 0 };
    const chart = layoutChart([{ score: 1 }, { score: null }, { score: -1 }], box);
    expect(chart.slots.map((s) => s.y)).toEqual([0, null, 100]);
  });
});

describe('livro', () => {
  const people = [
    { name: 'Rui', inBook: false, notes: 'segredo' },
    { name: 'Ana', inBook: true, notes: 'amiga', relation: '' },
  ];
  it('monta os capítulos I a V e respeita a escolha de publicar pessoas', () => {
    const base = buildBookSections([memory('1'), memory('2', { stage: 'maturidade' })]);
    expect(base.map((c) => c.numeral)).toEqual(['I', 'II', 'III']);
    expect(base[1].parts).toEqual([]);
    const extra = buildExtraBookSections(people, [{ label: 'Casa', description: '' }]);
    expect(extra.map((c) => c.numeral)).toEqual(['IV', 'V']);
    expect(extra[0].people.map((p) => p.name)).toEqual(['Ana']);
    expect(buildExtraBookSections([people[0]], [])).toEqual([]);
  });
  it('só envia para a web os capítulos escolhidos', () => {
    const chapters = [
      ...buildBookSections([memory('1', { narrative: 'um\n\ndois' })]),
      ...buildExtraBookSections(people, []),
    ];
    const web = buildWebSections(chapters, ['cap-1']);
    expect(web).toHaveLength(1);
    expect(web[0].blocks.map((b) => b.text)).toEqual(['Título 1', 'um', 'dois']);
    expect(JSON.stringify(buildWebSections(chapters, ['cap-1', 'cap-4']))).not.toContain('segredo');
  });
});

describe('colaboração', () => {
  const rui = { id: 'c1', name: 'Rui', scope: 'infantil', contributions: [] };
  const input = { title: 'T', narrative: 'N', stage: 'infantil' };
  it('respeita o âmbito', () => {
    expect(allowedStages(rui)).toHaveLength(1);
    expect(allowedStages({ scope: '' })).toHaveLength(5);
    expect(() => addContribution(rui, { ...input, stage: 'adulto' })).toThrow('âmbito');
  });
  it('só cria memória ao aprovar, e uma única vez', () => {
    const sent = addContribution(rui, input, NOW);
    const id = sent.contributions[0].id;
    expect(decideContribution(sent, id, false).memory).toBe(null);
    const ok = decideContribution(sent, id, true);
    expect(ok.memory).toMatchObject({ id: `m_${id}`, source: 'colaboracao', collaboratorId: 'c1' });
    expect(decideContribution(ok.collaborator, id, true).memory).toBe(null);
  });
});

describe('licença', () => {
  const base = { machineId: 'd1', verifiedAt: '2026-12-01T00:00:00.000Z', expiresAt: null };
  it('reconhece os formatos', () => {
    expect(codeType(generateDemoCode())).toBe('demo');
    expect(codeType(' LV2.abc_-.def ')).toBe('signed');
    expect(codeType('LV2.abc')).toBe(null);
  });
  it('só mostra verificada com resultado recente do servidor para este dispositivo', () => {
    const at = (l, now = NOW) => licenceState(l, 'd1', now);
    expect(at(null)).toBe('pendente');
    expect(at({ ...base, status: 'verified' })).toBe('verified');
    expect(at({ ...base, status: 'verified' }, new Date('2027-02-01'))).toBe('stale');
    expect(at({ ...base, status: 'verified', machineId: 'd2' })).toBe('invalid');
    expect(at({ ...base, status: 'verified', expiresAt: '2026-12-10T00:00:00.000Z' })).toBe(
      'expired',
    );
    expect(at({ ...base, status: 'demo' })).toBe('demo');
  });
});

describe('estúdio', () => {
  it('ajusta píxeis', () => {
    const px = () => new Uint8ClampedArray([100, 150, 200, 255]);
    expect([...adjustPixels(px(), {})]).toEqual([100, 150, 200, 255]);
    const grey = adjustPixels(px(), { saturation: 0 });
    expect(grey[0]).toBe(grey[1]);
    expect(adjustPixels(px(), { brightness: 200 })[2]).toBe(255);
  });
  it('recorta e redimensiona', () => {
    expect(cropBox(200, 100, { left: 10, right: 10, top: 50, scale: 50 })).toEqual({
      x: 20,
      y: 50,
      w: 160,
      h: 50,
      outW: 80,
      outH: 25,
    });
    expect(fitWithin(4000, 2000, 1000)).toEqual({ width: 1000, height: 500 });
  });
  it('a mesma memória dá a mesma ilustração', () => {
    expect(composeScene('mar', 'alegria')).toEqual(composeScene('mar', 'alegria'));
    expect(composeScene('mar', 'alegria')).not.toEqual(composeScene('serra', 'alegria'));
    const r = seededRandom(1);
    Array.from({ length: 50 }, r).forEach((v) => expect(v >= 0 && v < 1).toBe(true));
  });
});

describe('vida digital', () => {
  it('cria 7 blocos, valida e compara com o perfil', () => {
    const plan = createVidaPlan({ name: 'Ana', birth: '1960-01-01', marital: '' }, NOW);
    expect(plan.blocks).toHaveLength(7);
    expect(setBlockStatus(plan, 'redes', 'falso').blocks[0].status).toBe('falso');
    const profile = { fullName: 'ana', birthDate: '1961-01-01', maritalStatus: 'x' };
    expect(compareWithProfile(plan, profile)).toHaveLength(1);
  });
});
