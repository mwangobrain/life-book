# Servidor — O Livro Vivo v2

Node 20+ e SQLite (better-sqlite3), sem ORM. O servidor é **opcional** e nunca bloqueia o cliente offline.

## Arranque rápido

```bash
cd server
cp .env.example .env
# edite .env: JWT_SECRET (openssl rand -hex 32) e ADMIN_PASSWORD
npm ci
npm start          # http://127.0.0.1:8787/api/v1/health
npm test           # 28 testes de integração (node:test)
```

Com Docker (a partir da raiz do pacote):

```bash
docker compose up --build -d
curl http://127.0.0.1:8787/api/v1/health
docker compose logs -f server
```

## O que faz

- **Auth** (`/api/v1/auth/*`): registo/login com argon2id, access token JWT HS256 (15 min), refresh token opaco com rotação e revogação de família em reutilização.
- **Sync E2E** (`/api/v1/sync/*`): o servidor guarda apenas um **blob opaco versionado** (AES-256-GCM cifrado no cliente). `PUT` com `baseVersion` obsoleta devolve `409 version_conflict` com `currentVersion`. Tombsones e fusão registo a registo vivem **dentro** do payload cifrado — o servidor não os interpreta. A BD só contém ciphertext, IV, salt, KDF e metadados.
- **Licenças Ed25519** (`/api/v1/license/*`, `/api/v1/admin/licenses*`): códigos assinados `LV2.<payload_b64url>.<assinatura_b64url>`; chave pública em `GET /api/v1/license/public-key` para verificação **offline** no cliente. Ativação por dispositivo, limite de dispositivos, revogação e expiração. **A licença nunca tranca funcionalidades locais.**
- **Livro Web público** (`/api/v1/book/*`, `/book/:shareId`): partilhas read-only com credenciais temporárias (username + password em argon2id), expiração, limite de aberturas, revogação imediata, página HTML do leitor com CSP, `noindex`, `user-select:none` e bloqueio de impressão (dissuasão, não proteção contra captura de ecrã).
- **Vida Digital** (`/api/v1/vida/*`): pesquisa do nome em quatro frentes com **Tavily**, triagem e resumo com **Gemini**, achados guardados em `vida_searches`/`vida_findings` e marcação verdadeiro/especulação/falso por achado (§12). Fontes próprias (§13): links (Tavily `/extract`), PDF/DOCX/TXT (`pdf-parse`, `mammoth`) e texto colado viram uma **proposta** de título, narrativa, factos e etapa; só uma fonte **aprovada** cria memória. Sem `TAVILY_API_KEY` + `GEMINI_API_KEY` responde `503 vida_unavailable` e nunca inventa resultados. Os testes usam fornecedores falsos injetados (`vidaProviders` em `buildServer`) — zero chamadas reais.
- **Rate limiting** em memória por IP/email/partilha/utilizador, CORS por lista, cabeçalhos de segurança, limite de corpo 10 MiB.

Contrato normativo: [`../docs/api-contract.md`](../docs/api-contract.md) (v1.1).

## Chaves de licença

- Chave privada Ed25519: `LICENSE_PRIVATE_KEY` (PEM) ou `LICENSE_PRIVATE_KEY_PATH` (ficheiro, 0600). Em desenvolvimento é gerada automaticamente em `data/keys/license-ed25519-private.pem`.
- **Camada comercial** (§15): `GET /api/v1/public/packages`, pedido público em `/api/v1/license-requests` com referência de pagamento, comprovativo em `data/comprovativos` (fora do git, nome opaco, 5 MB, tipo confirmado pelos bytes), e painel em `/api/v1/admin/*` (pedidos, pacotes, contas com quota e consumo, definições e auditoria). A aprovação cria a conta com palavra-passe temporária, emite um código Ed25519 de um só utilizador (`sub` + `pkg`) e envia as credenciais por SMTP; sem SMTP, a mensagem fica pronta no painel. Quotas: `PUT /sync/snapshot` acima do pacote → `413 quota_exceeded`.
- **Faça backup da chave privada**: sem ela não se emitem nem reemitem licenças.
- A chave pública correspondente sai de `GET /api/v1/license/public-key`; o cliente deve fixá-la no build (nunca a pedir em runtime para o caminho offline).
- Admin: bootstrap por `ADMIN_EMAIL`/`ADMIN_PASSWORD` ou `npm run admin:create -- --email a@b.c --password 'forte'`.

## Variáveis de ambiente

Ver `.env.example`. Principais: `PORT` (8787), `HOST` (0.0.0.0), `DB_PATH`, `JWT_SECRET` (≥32), `ADMIN_EMAIL`/`ADMIN_PASSWORD`, `LICENSE_PRIVATE_KEY`/`LICENSE_PRIVATE_KEY_PATH`, `LICENSE_KEY_ID`, `CORS_ORIGINS`, `MAX_BODY_BYTES`, `TRUST_PROXY`, `RATE_LIMIT_DISABLED` (testes), para a camada comercial `PAYMENT_IBAN`/`PAYMENT_ENTITY`/`PAYMENT_HOLDER`/`PAYMENT_NOTE`, `REFERENCE_PREFIX`, `EVIDENCIAS_DIR`, `COMPROVATIVO_MAX_BYTES`, `SMTP_HOST`/`SMTP_PORT`/`SMTP_SECURE`/`SMTP_USER`/`SMTP_PASS`/`SMTP_FROM`/`SMTP_FROM_NAME`, `APP_PUBLIC_URL`, colaboração à distância `COLLAB_LINK_DAYS`/`COLLAB_MAX_FILE_BYTES`, Ethical Will por email `SEALS_CHECK_MINUTES`, ilustração `GEMINI_IMAGE_MODEL`/`ILLUSTRATE_GEMINI_TIMEOUT_MS`, conversa segura `CONVERSA_GEMINI_TIMEOUT_MS`, voz para texto `TRANSCRIBE_GEMINI_TIMEOUT_MS`/`TRANSCRIBE_MAX_BYTES`/`TRANSCRIBE_MAX_CHARS` (usa `GEMINI_API_KEY`), e para a Vida Digital `TAVILY_API_KEY`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `VIDA_TAVILY_TIMEOUT_MS`, `VIDA_GEMINI_TIMEOUT_MS`, `VIDA_MAX_FINDINGS`, `VIDA_EXTRACT_TIMEOUT_MS`, `VIDA_MAX_SOURCE_CHARS`, `VIDA_MAX_DOCUMENT_BYTES`, `VIDA_GEMINI_SOURCE_CHARS`.

### Chaves da Vida Digital (Render)

No painel do serviço da API: **Environment** → *Add Environment Variable* → `TAVILY_API_KEY` e `GEMINI_API_KEY` (e, se quiser, `GEMINI_MODEL`). Gravar e fazer *Manual Deploy*; sem as duas a rota responde `503` com `details.missing` a dizer qual falta.

## Estrutura

```
server/
  src/server.js        arranque HTTP + bootstrap admin
  src/app.js           router, auth, rate limiting, erros
  src/routes/          auth, sync, license, admin, book, vida, vida-sources, books, voz, conversa, collab
  src/vida/            pesquisa (Tavily/Gemini), fontes próprias e documentos
  src/voz/             transcrição de áudio (Gemini) — o áudio não é guardado
  src/conversa/        acompanhante da conversa segura — nada é guardado
  src/collab/          links públicos de colaboração e textos dos emails
  src/license.js       Ed25519 (emitir/verificar código)
  src/crypto.js        argon2id, JWT HS256, helpers
  src/schema.js        esquema SQL idempotente
  src/rate-limit.js    janela deslizante em memória
  scripts/create-admin.js
  test/                37 testes de integração (node:test)
  Dockerfile
```

## Limitações honestas

- Rate limiting em memória (reinicia com o processo; para multi-instância usar Redis — fora do v2).
- Sem pagamento automático: o admin emite códigos.
- O Livro Web publica conteúdo em claro no servidor (é uma publicação explícita do proprietário); o sync continua E2E.
- `TRUST_PROXY=1` só deve ser usado atrás de reverse proxy que defina `X-Forwarded-For`/`X-Forwarded-Proto`.
