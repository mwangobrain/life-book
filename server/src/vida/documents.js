// Extração de texto de documentos publicados (PDF, DOCX e TXT).
// As bibliotecas só são carregadas quando o formato pedido é mesmo esse.
import { ProviderError } from './providers.js';

export const DOCUMENT_FORMATS = Object.freeze({
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain',
});

const BY_EXTENSION = { pdf: 'pdf', docx: 'docx', txt: 'txt' };
const BY_MIME = {
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/msword': 'docx',
  'text/plain': 'txt',
  'text/markdown': 'txt',
};

/**
 * Formato do documento a partir do tipo MIME ou, na falta dele, da extensão.
 * @returns {'pdf'|'docx'|'txt'|''}
 */
export function documentFormat({ mime = '', nome = '' } = {}) {
  const clean = String(mime || '').toLowerCase().split(';')[0].trim();
  if (BY_MIME[clean]) return BY_MIME[clean];
  const extension = String(nome || '').toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  return BY_EXTENSION[extension] || '';
}

function cleanText(raw) {
  return String(raw || '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u0000/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Texto de um PDF, DOCX ou TXT já em memória. */
export async function extractDocumentText({ buffer, mime = '', nome = '' } = {}) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) {
    throw new ProviderError('invalid', 0, 'O documento está vazio.');
  }
  const format = documentFormat({ mime, nome });
  if (!format) {
    throw new ProviderError(
      'invalid',
      0,
      'Formato não suportado. Envia um PDF, DOCX ou TXT; as imagens ficam para depois.',
    );
  }
  try {
    if (format === 'txt') return cleanText(buffer.toString('utf8').replace(/^\uFEFF/, ''));
    if (format === 'docx') {
      const mammoth = await import('mammoth');
      const { value } = await mammoth.extractRawText({ buffer });
      return cleanText(value);
    }
    const { PDFParse } = await import('pdf-parse');
    const parser = new PDFParse({ data: buffer });
    try {
      // Sem o marcador "— 1 of N —" que a biblioteca põe entre páginas.
      const result = await parser.getText({ pageJoiner: '\n' });
      return cleanText(result?.text);
    } finally {
      await parser.destroy().catch(() => {});
    }
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    throw new ProviderError('invalid', 0, 'Não consegui ler o documento. Confirma que não está protegido ou corrompido.');
  }
}
