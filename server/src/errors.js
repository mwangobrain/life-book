// Erros da API — todos com o formato { error: { code, message, details? } }.
export class ApiError extends Error {
  constructor(status, code, message, details, headers = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.headers = headers;
  }
}

export const errors = {
  invalidRequest: (message = 'Pedido inválido.', details) =>
    new ApiError(400, 'invalid_request', message, details),
  unauthorized: (message = 'Não autenticado.', details) =>
    new ApiError(401, 'unauthorized', message, details),
  invalidCredentials: (message = 'Credenciais inválidas.') =>
    new ApiError(401, 'invalid_credentials', message),
  forbidden: (message = 'Sem permissão.') => new ApiError(403, 'forbidden', message),
  licenseRevoked: (message = 'Licença revogada.') => new ApiError(403, 'license_revoked', message),
  notFound: (message = 'Recurso não encontrado.') => new ApiError(404, 'not_found', message),
  gone: (message = 'Este recurso já não está disponível.') => new ApiError(410, 'gone', message),
  conflict: (message = 'Esta ação já não é possível.') => new ApiError(409, 'conflict', message),
  licenseInvalid: (message = 'Código de licença inválido.') =>
    new ApiError(404, 'license_invalid', message),
  methodNotAllowed: (message = 'Método não permitido.') =>
    new ApiError(405, 'method_not_allowed', message),
  versionConflict: (currentVersion, updatedAt) =>
    new ApiError(409, 'version_conflict', 'Versão obsoleta do snapshot.', {
      currentVersion,
      updatedAt,
    }),
  emailTaken: (message = 'Email já registado.') => new ApiError(409, 'email_taken', message),
  deviceLimitReached: (seatsUsed, maxDevices) =>
    new ApiError(409, 'device_limit_reached', 'Limite de dispositivos atingido.', {
      seatsUsed,
      maxDevices,
    }),
  licenseExpired: (message = 'Licença expirada.') => new ApiError(410, 'license_expired', message),
  shareExpired: (message = 'Credencial de leitura expirada ou revogada.') =>
    new ApiError(410, 'share_expired', message),
  payloadTooLarge: (message = 'Corpo do pedido demasiado grande.') =>
    new ApiError(413, 'payload_too_large', message),
  quotaExceeded: (quotaBytes, size) =>
    new ApiError(
      413,
      'quota_exceeded',
      'O teu pacote de armazenamento está cheio. O que já tens continua seguro neste dispositivo.',
      { quotaBytes, size },
    ),
  unsupportedMediaType: (message = 'Content-Type deve ser application/json.') =>
    new ApiError(415, 'unsupported_media_type', message),
  validationError: (message = 'Dados inválidos.', fields) =>
    new ApiError(422, 'validation_error', message, fields ? { fields } : undefined),
  vidaUnavailable: (missing) =>
    new ApiError(
      503,
      'vida_unavailable',
      'A pesquisa automática não está configurada no servidor.',
      { missing, message: 'Faltam as chaves da pesquisa (Tavily) ou da triagem (Gemini).' },
    ),
  sourceExtractionFailed: (
    message = 'Não consegui ler esta fonte. Podes copiar o texto e colá-lo à mão.',
  ) => new ApiError(422, 'source_extraction_failed', message),
  sourceLocked: (message = 'Esta fonte já foi aprovada ou rejeitada.') =>
    new ApiError(409, 'source_locked', message),
  conversaUnavailable: (missing) =>
    new ApiError(
      503,
      'conversa_unavailable',
      'O acompanhante não está configurado no servidor.',
      { missing, message: 'A conversa precisa da chave do Gemini (GEMINI_API_KEY).' },
    ),
  transcribeUnavailable: (missing) =>
    new ApiError(
      503,
      'transcribe_unavailable',
      'A transcrição de voz não está configurada no servidor.',
      { missing, message: 'A transcrição precisa da chave do Gemini (GEMINI_API_KEY).' },
    ),
  voiceEmpty: (
    message = 'Não percebi fala nesta gravação. Tenta outra vez, mais perto do microfone.',
  ) => new ApiError(422, 'voice_empty', message),
  booksUnavailable: (missing) =>
    new ApiError(503, 'books_unavailable', 'A escrita automática de livros não está configurada no servidor.', {
      missing,
      message: 'Falta a chave do Gemini (GEMINI_API_KEY).',
    }),
  planLimit: ({ funcionalidade, descricao, limite, plano }) =>
    new ApiError(
      402,
      'plan_limit',
      limite === 0
        ? `O pacote ${plano || ''} não inclui ${descricao || funcionalidade}.`.replace('  ', ' ')
        : `Chegaste ao limite do pacote ${plano || ''}: ${descricao || funcionalidade} (${limite}).`.replace(
            '  ',
            ' ',
          ),
      { funcionalidade, limite, plano },
    ),
  importUnavailable: (missing) =>
    new ApiError(503, 'import_unavailable', 'A importação de memórias não está configurada no servidor.', {
      missing,
      message: 'A importação precisa da chave do Gemini (GEMINI_API_KEY).',
    }),
  followUpUnavailable: (missing) =>
    new ApiError(
      503,
      'follow_up_unavailable',
      'As perguntas de seguimento não estão configuradas no servidor.',
      { missing, message: 'Faltam as perguntas automáticas: falta a chave do Gemini (GEMINI_API_KEY).' },
    ),
  illustrateUnavailable: (missing) =>
    new ApiError(
      503,
      'illustrate_unavailable',
      'A ilustração por IA não está configurada no servidor.',
      { missing, message: 'Falta a chave do Gemini (GEMINI_API_KEY).' },
    ),
  bookLocked: (message = 'Este livro já está aprovado e não se altera.') =>
    new ApiError(409, 'book_locked', message),
  bookNoOutline: (message = 'Propõe primeiro o índice do livro.') =>
    new ApiError(409, 'book_no_outline', message),
  bookIncomplete: (capitulos, message = 'Há capítulos por escrever.') =>
    new ApiError(422, 'book_incomplete', message, { capitulos }),
  providerError: (message = 'Os serviços de pesquisa não responderam. Tenta de novo daqui a pouco.') =>
    new ApiError(502, 'provider_error', message),
  providerTimeout: (message = 'Os serviços de pesquisa demoraram demasiado tempo. Tenta de novo.') =>
    new ApiError(504, 'provider_timeout', message),
  rateLimited: (retryAfterSec) =>
    new ApiError(
      429,
      'rate_limited',
      'Demasiados pedidos. Tente novamente mais tarde.',
      undefined,
      { 'Retry-After': String(retryAfterSec) },
    ),
  internal: () => new ApiError(500, 'internal_error', 'Erro interno do servidor.'),
};
