// Limite de pedidos em memória — janela deslizante simples (reinicia com o servidor).
// Limites definidos em docs/api-contract.md §8.
export class SlidingWindowLimiter {
  constructor() {
    this.buckets = new Map();
  }

  /** @returns {{allowed: boolean, remaining: number, resetSec: number, retryAfterSec: number}} */
  check(key, limit, windowMs) {
    const now = Date.now();
    const cutoff = now - windowMs;
    let stamps = this.buckets.get(key);
    if (!stamps) {
      stamps = [];
      this.buckets.set(key, stamps);
    }
    // remover expirados
    while (stamps.length && stamps[0] <= cutoff) stamps.shift();
    if (stamps.length >= limit) {
      const oldest = stamps[0];
      const resetMs = oldest + windowMs - now;
      return {
        allowed: false,
        remaining: 0,
        resetSec: Math.max(1, Math.ceil(resetMs / 1000)),
        retryAfterSec: Math.max(1, Math.ceil(resetMs / 1000)),
      };
    }
    stamps.push(now);
    const resetSec = Math.max(1, Math.ceil((stamps[0] + windowMs - now) / 1000));
    return { allowed: true, remaining: limit - stamps.length, resetSec, retryAfterSec: 0 };
  }

  sweep() {
    const now = Date.now();
    for (const [key, stamps] of this.buckets) {
      while (stamps.length && stamps[0] <= now - 24 * 60 * 60 * 1000) stamps.shift();
      if (stamps.length === 0) this.buckets.delete(key);
    }
  }
}

export const RATE_RULES = {
  register: { limit: 5, windowMs: 15 * 60 * 1000, scope: 'ip' },
  login: { limit: 10, windowMs: 15 * 60 * 1000, scope: 'ip' },
  loginEmail: { limit: 5, windowMs: 15 * 60 * 1000, scope: 'email' },
  refresh: { limit: 30, windowMs: 15 * 60 * 1000, scope: 'ip' },
  licenseVerify: { limit: 20, windowMs: 15 * 60 * 1000, scope: 'ip' },
  licenseVerifyCode: { limit: 10, windowMs: 15 * 60 * 1000, scope: 'license' },
  bookUnlock: { limit: 5, windowMs: 5 * 60 * 1000, scope: 'ip+share' },
  // Cada pesquisa gasta quatro chamadas à Tavily e uma ao Gemini.
  vidaSearch: { limit: 6, windowMs: 15 * 60 * 1000, scope: 'user' },
  // Cada fonte própria gasta uma extração e uma proposta: 10 por hora por utilizador.
  vidaSources: { limit: 10, windowMs: 60 * 60 * 1000, scope: 'user' },
  // Cada índice ou capítulo é uma escrita completa do Gemini: 5 por hora por utilizador.
  bookGenerate: { limit: 5, windowMs: 60 * 60 * 1000, scope: 'user' },
  // Colaboração pública (§18): limites por endereço e por link, sem conta.
  collabPublic: { limit: 60, windowMs: 60 * 60 * 1000, scope: 'ip' },
  collabSubmit: { limit: 20, windowMs: 60 * 60 * 1000, scope: 'ip+share' },
  collabTranscribe: { limit: 30, windowMs: 60 * 60 * 1000, scope: 'ip+share' },
  collabInvite: { limit: 5, windowMs: 60 * 60 * 1000, scope: 'ip+share' },
  collabReview: { limit: 300, windowMs: 60 * 1000, scope: 'user' },
  // Ilustração (§20): cada imagem é uma chamada paga ao Gemini — 20 por hora.
  illustrate: { limit: 20, windowMs: 60 * 60 * 1000, scope: 'user' },
  // Ethical Will entregue por email (§19): abertura pública e reenvios.
  sealPublic: { limit: 60, windowMs: 60 * 60 * 1000, scope: 'ip' },
  sealCreate: { limit: 20, windowMs: 60 * 60 * 1000, scope: 'user' },
  sealResend: { limit: 10, windowMs: 60 * 60 * 1000, scope: 'user' },
  // Ficheiros cifrados (§28): 120 envios por hora e 600 descarregamentos.
  blobUpload: { limit: 120, windowMs: 60 * 60 * 1000, scope: 'user' },
  // Trazer um livro já escrito (§25.3): gravar até 400 mil caracteres — 10 por hora.
  bookImport: { limit: 10, windowMs: 60 * 60 * 1000, scope: 'user' },
  // Importação (§24): dividir um texto em memórias é uma escrita do Gemini — 30 por hora;
  // transcrever um ficheiro de áudio ou vídeo, 20 por hora.
  importStructure: { limit: 30, windowMs: 60 * 60 * 1000, scope: 'user' },
  importTranscribe: { limit: 20, windowMs: 60 * 60 * 1000, scope: 'user' },
  // Perguntas de seguimento (§21): cada pedido é uma chamada curta ao Gemini — 40 por hora.
  followUp: { limit: 40, windowMs: 60 * 60 * 1000, scope: 'user' },
  // Cada mensagem à conversa é uma chamada ao Gemini: 40 por hora por utilizador.
  conversa: { limit: 40, windowMs: 60 * 60 * 1000, scope: 'user' },
  // Cada transcrição gasta uma chamada ao Gemini com áudio: 30 por hora por utilizador.
  transcribe: { limit: 30, windowMs: 60 * 60 * 1000, scope: 'user' },
  authed: { limit: 300, windowMs: 60 * 1000, scope: 'user' },
  authedIp: { limit: 600, windowMs: 60 * 1000, scope: 'ip' },
  // Camada comercial (§15): pedidos do site público e comprovativos.
  licenseRequestCreate: { limit: 5, windowMs: 60 * 60 * 1000, scope: 'ip' },
  licenseRequestProof: { limit: 10, windowMs: 60 * 60 * 1000, scope: 'ip' },
  publicRead: { limit: 120, windowMs: 60 * 1000, scope: 'ip' },
};
