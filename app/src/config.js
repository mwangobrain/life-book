/** Configuração fixada em cada distribuição da aplicação. */

/**
 * Chave pública Ed25519 das licenças: 32 bytes em Base64, o campo `publicKey` de
 * `GET /api/v1/license/public-key` do servidor de produção.
 * Vazia, a assinatura só pode ser confirmada com a chave que o servidor indicado devolver,
 * e um código novo não pode ser confirmado sem rede.
 */
export const LICENCE_PUBLIC_KEY = '';
