// Configuração central do servidor — tudo por variáveis de ambiente (ver .env.example).
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');

function intOr(value, fallback) {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) ? n : fallback;
}

function boolOr(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

function listOr(value, fallback) {
  if (!value) return fallback;
  return String(value).split(',').map((s) => s.trim()).filter(Boolean);
}

export function loadConfig(env = process.env) {
  const nodeEnv = env.NODE_ENV || 'development';
  const defaultCors = [
    'http://localhost:8099',
    'http://127.0.0.1:8099',
    'https://tauri.localhost',
    'http://tauri.localhost',
    'tauri://localhost',
  ];
  const dataDir = path.resolve(ROOT_DIR, env.DATA_DIR || 'data');
  const dbPath = path.resolve(ROOT_DIR, env.DB_PATH || path.join(dataDir, 'livro-vivo.sqlite'));

  return {
    nodeEnv,
    port: intOr(env.PORT, 8787),
    host: env.HOST || '0.0.0.0',
    dataDir,
    dbPath,
    jwtSecret: env.JWT_SECRET || '',
    accessTokenTtlSec: intOr(env.ACCESS_TOKEN_TTL, 900),
    refreshTokenTtlDays: intOr(env.REFRESH_TOKEN_TTL_DAYS, 30),
    bookTokenTtlSec: intOr(env.BOOK_TOKEN_TTL, 1800),
    maxBodyBytes: intOr(env.MAX_BODY_BYTES, 10 * 1024 * 1024),
    maxCiphertextBytes: intOr(env.MAX_CIPHERTEXT_BYTES, 8 * 1024 * 1024),
    corsOrigins: listOr(env.CORS_ORIGINS, defaultCors),
    trustProxy: boolOr(env.TRUST_PROXY, false),
    rateLimitDisabled: boolOr(env.RATE_LIMIT_DISABLED, false),
    adminEmail: env.ADMIN_EMAIL || '',
    adminPassword: env.ADMIN_PASSWORD || '',
    licensePrivateKey: env.LICENSE_PRIVATE_KEY || '',
    licensePrivateKeyPath:
      env.LICENSE_PRIVATE_KEY_PATH || path.join(dataDir, 'keys', 'license-ed25519-private.pem'),
    licenseKeyId: env.LICENSE_KEY_ID || 'lv2-lic-2026-01',
    // Vida Digital: pesquisa (Tavily) e triagem (Gemini). Sem chaves, a rota responde 503.
    tavilyApiKey: env.TAVILY_API_KEY || '',
    geminiApiKey: env.GEMINI_API_KEY || '',
    geminiModel: env.GEMINI_MODEL || 'gemini-2.5-flash',
    vidaTavilyTimeoutMs: intOr(env.VIDA_TAVILY_TIMEOUT_MS, 15000),
    vidaGeminiTimeoutMs: intOr(env.VIDA_GEMINI_TIMEOUT_MS, 25000),
    vidaMaxFindings: intOr(env.VIDA_MAX_FINDINGS, 60),
    // Fontes próprias (§13): extração, proposta e limites.
    vidaExtractTimeoutMs: intOr(env.VIDA_EXTRACT_TIMEOUT_MS, 20000),
    vidaMaxSourceChars: intOr(env.VIDA_MAX_SOURCE_CHARS, 200000),
    vidaMaxDocumentBytes: intOr(env.VIDA_MAX_DOCUMENT_BYTES, 10 * 1024 * 1024),
    vidaGeminiSourceChars: intOr(env.VIDA_GEMINI_SOURCE_CHARS, 12000),
    // Livros (§14): escrita de índice e capítulos com o Gemini.
    bookGeminiTimeoutMs: intOr(env.BOOK_GEMINI_TIMEOUT_MS, 45000),
    bookMaxMaterialChars: intOr(env.BOOK_MAX_MATERIAL_CHARS, 40000),
    bookMaxChapterWords: intOr(env.BOOK_MAX_CHAPTER_WORDS, 2500),
    // Voz para texto (§16): gravação ou ficheiro de áudio transcrito pelo Gemini.
    transcribeGeminiTimeoutMs: intOr(env.TRANSCRIBE_GEMINI_TIMEOUT_MS, 45000),
    transcribeMaxBytes: intOr(env.TRANSCRIBE_MAX_BYTES, 12 * 1024 * 1024),
    transcribeMaxChars: intOr(env.TRANSCRIBE_MAX_CHARS, 20000),
    // Conversa segura (§17): o acompanhante responde com o Gemini.
    conversaGeminiTimeoutMs: intOr(env.CONVERSA_GEMINI_TIMEOUT_MS, 45000),

    // Ficheiros dos utilizadores (§28): fotografia, áudio e vídeo cifrados no servidor.
    blobsDir: env.BLOBS_DIR || path.join(path.dirname(env.DB_PATH || './data/livro-vivo.sqlite'), 'blobs'),
    blobMaxBytes: intOr(env.BLOB_MAX_BYTES, 64 * 1024 * 1024),

    // Livro já escrito (§25.3): texto que entra diretamente para a biblioteca.
    bookImportMaxChars: intOr(env.BOOK_IMPORT_MAX_CHARS, 400000),

    // Importação de memórias (§24): ler um ficheiro e dividi-lo em memórias.
    importGeminiTimeoutMs: intOr(env.IMPORT_GEMINI_TIMEOUT_MS, 60000),
    importMaxFileBytes: intOr(env.IMPORT_MAX_FILE_BYTES, 12 * 1024 * 1024),

    // Perguntas de seguimento (§21): uma chamada curta ao Gemini por pedido.
    seguimentoGeminiTimeoutMs: intOr(env.SEGUIMENTO_GEMINI_TIMEOUT_MS, 30000),

    // Colaboração à distância (§18): link público e memórias enviadas.
    collabLinkDays: intOr(env.COLLAB_LINK_DAYS, 60),
    collabMaxFileBytes: intOr(env.COLLAB_MAX_FILE_BYTES, 5 * 1024 * 1024),

    // Ilustração de memórias (§20): o texto é o prompt e o Gemini devolve a imagem.
    geminiImageModel: env.GEMINI_IMAGE_MODEL || 'gemini-2.5-flash-image',
    illustrateGeminiTimeoutMs: intOr(env.ILLUSTRATE_GEMINI_TIMEOUT_MS, 60000),

    // Ethical Will por email (§19): verificação das cartas vencidas de quanto em quanto tempo.
    sealsCheckMinutes: intOr(env.SEALS_CHECK_MINUTES, 10),

    // Pergunta da semana (§23): de quanto em quanto tempo se vê quem já devia ter recebido.
    digestCheckMinutes: intOr(env.DIGEST_CHECK_MINUTES, 30),

    // Camada comercial (§15): pedidos, comprovativos e entrega de credenciais.
    comprovativosDir: path.resolve(
      ROOT_DIR,
      env.EVIDENCIAS_DIR || path.join(dataDir, 'comprovativos'),
    ),
    comprovativoMaxBytes: intOr(env.COMPROVATIVO_MAX_BYTES, 5 * 1024 * 1024),
    // Referência de pagamento: formato configurável no painel (prefixo + ano + sequência).
    referencePrefix: env.REFERENCE_PREFIX || 'LV',
    // Dados de pagamento: valores iniciais; o painel grava-os na tabela settings.
    paymentIban: env.PAYMENT_IBAN || '',
    paymentEntity: env.PAYMENT_ENTITY || '',
    paymentHolder: env.PAYMENT_HOLDER || '',
    paymentNote: env.PAYMENT_NOTE || '',
    // Pacotes iniciais: preços em centavos, por ambiente, para sobreviverem aos deploys
    // (no plano gratuito a base é recriada a cada publicação).
    packageCurrency: env.PACKAGE_CURRENCY || 'AOA',
    // Preços anuais dos três planos (§15.9). 0 = usa o valor de `comercial/planos.js`.
    packagePrices: {
      pkg_essencial: intOr(env.PACKAGE_ESSENCIAL_CENTS, 0),
      pkg_familia: intOr(env.PACKAGE_FAMILIA_CENTS, 0),
      pkg_arquivo: intOr(env.PACKAGE_ARQUIVO_CENTS, 0),
    },
    // SMTP: sem host/remetente o admin vê a mensagem pronta e a entrega fica «por enviar».
    smtpHost: env.SMTP_HOST || '',
    smtpPort: intOr(env.SMTP_PORT, 587),
    smtpSecure: boolOr(env.SMTP_SECURE, false),
    smtpUser: env.SMTP_USER || '',
    smtpPass: env.SMTP_PASS || '',
    smtpFrom: env.SMTP_FROM || '',
    smtpFromName: env.SMTP_FROM_NAME || 'O Livro Vivo',
    smtpTimeoutMs: intOr(env.SMTP_TIMEOUT_MS, 15000),
    // Cópia fixa do painel de licenças, para os emails indicarem onde entrar.
    appPublicUrl: env.APP_PUBLIC_URL || 'https://livro-vivo-app.onrender.com',
    appVersion: '2.0.0',
    apiVersion: 'v1',
  };
}

export function assertConfig(config) {
  if (!config.jwtSecret || config.jwtSecret.length < 32) {
    throw new Error(
      'JWT_SECRET em falta ou demasiado curto (mínimo 32 caracteres). Defina-o em .env ou no ambiente.',
    );
  }
  return config;
}
