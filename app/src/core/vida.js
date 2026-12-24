/** Vida Digital: plano de pesquisa e comparação com o perfil. Funções puras. */
import { VIDA_BLOCOS } from './constants.js';
import { normalize } from './text.js';
import { formatDate } from './dates.js';

export function createVidaPlan(data, now = new Date()) {
  return {
    ...data,
    generatedAt: now.toISOString(),
    blocks: VIDA_BLOCOS.map(({ id }) => ({ id, status: 'pending' })),
  };
}

export function setBlockStatus(plan, blockId, status, now = new Date()) {
  return {
    ...plan,
    blocks: plan.blocks.map((b) =>
      b.id === blockId ? { ...b, status, validatedAt: now.toISOString() } : b,
    ),
  };
}

/** Diferenças entre o que se escreveu no plano e o que está no perfil. @returns {string[]} */
export function compareWithProfile(plan, profile) {
  const diffs = [];
  if (normalize(plan.name) !== normalize(profile.fullName)) {
    diffs.push(`O nome no plano é “${plan.name}”; no perfil é “${profile.fullName}”.`);
  }
  if (plan.birth && plan.birth !== profile.birthDate) {
    diffs.push(
      `A data de nascimento no plano é ${formatDate(plan.birth)}; no perfil é ${formatDate(profile.birthDate)}.`,
    );
  }
  if (plan.marital && plan.marital !== profile.maritalStatus) {
    diffs.push(
      `O estado civil no plano é “${plan.marital}”; no perfil é “${profile.maritalStatus}”.`,
    );
  }
  return diffs;
}

/** Regista o que se encontrou num bloco. */
export const setBlockNotes = (plan, blockId, notes) => ({
  ...plan,
  blocks: plan.blocks.map((b) => (b.id === blockId ? { ...b, notes } : b)),
});
