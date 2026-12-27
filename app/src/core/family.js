/**
 * A árvore das pessoas (§27): famílias em gerações, amigos, colegas e outros em círculos.
 *
 * O que liga uma pessoa a outra é o campo `parents` (ids de quem a trouxe ao mundo ou a
 * criou). Quem não tem pais na lista é raiz — avô, bisavó, um tio sem registo dos pais.
 * Funções puras: nada aqui toca no repositório.
 */

export const GRUPOS = Object.freeze([
  { id: 'familia', nome: 'Famílias', descricao: 'As gerações: quem veio antes, quem veio depois.' },
  { id: 'amigos', nome: 'Amigos', descricao: 'Os que escolheste ao longo da vida.' },
  { id: 'colegas', nome: 'Colegas', descricao: 'Com quem trabalhaste, estudaste ou construíste.' },
  { id: 'outros', nome: 'Outros', descricao: 'Quem teve importância sem caber nas outras caixas.' },
]);

export const grupoDe = (pessoa) =>
  GRUPOS.some((g) => g.id === (pessoa && pessoa.grupo)) ? pessoa.grupo : 'familia';

/**
 * Gerações de uma família: nível 0 são as raízes (sem pais na lista), nível 1 os filhos,
 * e assim por diante. Um ciclo (dados estragados) nunca gira para sempre.
 *
 * @param {object[]} pessoas
 * @returns {{niveis: string[][], porId: Map<string, object>, filhos: Map<string, string[]>}}
 */
export function geracoes(pessoas = []) {
  const porId = new Map(pessoas.map((p) => [p.id, p]));
  const filhos = new Map(pessoas.map((p) => [p.id, []]));
  const paisDe = new Map();
  pessoas.forEach((p) => {
    const pais = (Array.isArray(p.parents) ? p.parents : []).filter(
      (id) => porId.has(id) && id !== p.id,
    );
    paisDe.set(p.id, pais);
    pais.forEach((pai) => filhos.get(pai).push(p.id));
  });

  const nivel = new Map();
  const visitar = (id, profundidade, caminho = new Set()) => {
    if (caminho.has(id)) return profundidade; // ciclo: para aqui
    const atual = nivel.get(id);
    if (atual !== undefined && atual >= profundidade) return atual;
    nivel.set(id, profundidade);
    caminho.add(id);
    let maior = profundidade;
    (filhos.get(id) || []).forEach((filho) => {
      maior = Math.max(maior, visitar(filho, profundidade + 1, caminho));
    });
    caminho.delete(id);
    return maior;
  };

  const raizes = pessoas.filter((p) => (paisDe.get(p.id) || []).length === 0);
  raizes.forEach((p) => visitar(p.id, 0));
  // Quem ficou de fora (só possível num ciclo) entra no último nível conhecido.
  pessoas.forEach((p) => {
    if (!nivel.has(p.id)) nivel.set(p.id, 0);
  });

  const niveis = [];
  [...nivel.entries()].forEach(([id, n]) => {
    niveis[n] = niveis[n] || [];
    niveis[n].push(id);
  });
  for (let i = 0; i < niveis.length; i += 1) {
    if (!niveis[i]) niveis[i] = [];
  }
  return { niveis, porId, filhos };
}

/** Nomes dos pais de alguém, para o cartão dizer de quem é filho. */
export const nomesDosPais = (pessoa, porId) =>
  (Array.isArray(pessoa && pessoa.parents) ? pessoa.parents : [])
    .map((id) => (porId.get(id) || {}).name)
    .filter(Boolean);

/** Os grupos com as pessoas de cada um, pela ordem dos grupos. */
export function porGrupo(pessoas = []) {
  return GRUPOS.map((grupo) => ({
    ...grupo,
    pessoas: pessoas
      .filter((p) => grupoDe(p) === grupo.id)
      .sort((a, b) => String(a.name).localeCompare(String(b.name), 'pt')),
  }));
}
