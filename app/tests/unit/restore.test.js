// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { restorePlan } from '../../src/features/dados.js';
import { emptySnapshot } from '../../src/core/schema.js';

const perfil = (id, fullName) => ({
  id,
  updatedAt: '2026-12-20T10:00:00.000Z',
  fullName,
  birthDate: '',
  maritalStatus: '',
  zodiacEnabled: false,
  createdAt: '2026-12-20T10:00:00.000Z',
});

const copia = (nome, id = 'pf-demo') => ({ ...emptySnapshot(), profile: [perfil(id, nome)] });

describe('restauro de uma cópia', () => {
  it('uma cópia de outro livro abre num perfil novo', () => {
    const plano = restorePlan([{ id: 'pf-miguel' }], copia('Manuel Kiala Domingos'), 'pf-miguel');
    expect(plano).toEqual({ mode: 'novo', name: 'Manuel Kiala Domingos' });
  });

  it('uma cópia do próprio perfil aberto junta-se a ele', () => {
    const plano = restorePlan(
      [{ id: 'pf-miguel' }],
      copia('Miguel Evaristo', 'pf-miguel'),
      'pf-miguel',
    );
    expect(plano.mode).toEqual('juntar');
  });

  it('uma cópia de outro perfil que já existe no dispositivo junta-se a ele', () => {
    const plano = restorePlan(
      [{ id: 'pf-miguel' }, { id: 'pf-demo' }],
      copia('Manuel Kiala Domingos'),
      'pf-miguel',
    );
    expect(plano).toMatchObject({ mode: 'juntar', name: 'Manuel Kiala Domingos' });
  });

  it('uma cópia sem perfil junta-se ao perfil aberto', () => {
    const plano = restorePlan([{ id: 'pf-miguel' }], emptySnapshot(), 'pf-miguel');
    expect(plano.mode).toEqual('juntar');
  });
});
