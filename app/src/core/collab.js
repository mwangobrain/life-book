/** Colaboração: contributos pendentes e aprovação do principal. Funções puras. */
import { STAGES, stageById } from './constants.js';
import { createMemory } from './memories.js';
import { uid } from './text.js';

/** Etapas em que um colaborador pode escrever, conforme o âmbito definido pelo principal. */
export function allowedStages(collaborator) {
  const stage = stageById(collaborator.scope);
  return stage ? [stage] : [...STAGES];
}

/** Devolve o colaborador com mais um contributo pendente. */
export function addContribution(collaborator, input, now = new Date()) {
  const title = String(input.title || '').trim();
  const narrative = String(input.narrative || '').trim();
  if (!title || !narrative) throw new Error('O contributo precisa de título e narrativa.');
  if (!allowedStages(collaborator).some((s) => s.id === input.stage)) {
    throw new Error('Esta etapa está fora do âmbito deste colaborador.');
  }
  const stamp = now.toISOString();
  const contribution = {
    id: uid('ct'),
    title,
    narrative,
    people: String(input.people || '').trim(),
    period: String(input.period || '').trim(),
    stage: input.stage,
    date: stamp,
    status: 'pending',
    submittedAt: stamp,
    updatedAt: stamp,
  };
  return { ...collaborator, contributions: [...collaborator.contributions, contribution] };
}

/**
 * Aprova ou rejeita um contributo pendente.
 * O id da memória deriva do contributo: aprovar em dois dispositivos não duplica.
 * @returns {{collaborator: object, memory: object|null}}
 */
export function decideContribution(collaborator, contributionId, approve, now = new Date()) {
  const target = collaborator.contributions.find((c) => c.id === contributionId);
  if (!target || target.status !== 'pending') return { collaborator, memory: null };
  const decided = {
    ...target,
    status: approve ? 'approved' : 'rejected',
    updatedAt: now.toISOString(),
  };
  const memory = approve
    ? createMemory(
        {
          id: `m_${target.id}`,
          stage: target.stage,
          title: target.title,
          narrative: target.narrative,
          people: target.people,
          source: 'colaboracao',
          collaboratorId: collaborator.id,
        },
        now,
      )
    : null;
  return {
    collaborator: {
      ...collaborator,
      contributions: collaborator.contributions.map((c) => (c.id === contributionId ? decided : c)),
    },
    memory,
  };
}

/** Quantos contributos há em cada estado. */
export function contributionCounts(collaborator) {
  const counts = { pending: 0, approved: 0, rejected: 0 };
  collaborator.contributions.forEach((c) => {
    counts[c.status] += 1;
  });
  return counts;
}
