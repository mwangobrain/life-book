# O Livro Vivo v2 — Contrato da API (v1)

> **Versão do contrato:** 1.5 (rev. 2026-12-24: §14.6 Melhorar o capítulo a partir do que o autor escreve) · **API version:** `v1` · **Data:** 2026-12-24
> **Alterações 1.1 (ajustes de arquitetura):** licença passa a código assinado Ed25519 verificado offline com chave pública no cliente (§5); sync mantém blob opaco versionado com `409` e passa a documentar a fusão registo a registo e tombstones no payload cifrado (§4.6); origem `file://` sai do CORS (o portátil é executável Tauri; o build IIFE de ficheiro único não suporta sync) (§9).
> **Implementação de referência:** `server/` (Node 20 + SQLite, zero ORM).
> **Consumidores:** cliente web/desktop (`app/`), Livro Web público (browser), painel de administração.

Este documento é normativo para a integração do sync no cliente. O servidor **nunca** vê o conteúdo em claro do snapshot sincronizado (cifra ponta-a-ponta AES-256-GCM feita no cliente).

---

## 1. Convenções gerais

| Item | Valor |
|---|---|
| Base URL (produção típica) | `https://api.exemplo.ao` (self-hosted; local: `http://127.0.0.1:8787`) |
| Prefixo | `/api/v1` |
| Tipo de conteúdo | `application/json; charset=utf-8` (pedidos e respostas JSON) |
| Codificação | UTF-8. Todos os campos binários são **Base64 padrão** (RFC 4648 §4, com padding). |
| Datas | ISO-8601 UTC com milissegundos: `2026-12-22T08:16:45.123Z` |
| IDs | strings opacas (`usr_…`, `lic_…`, `sh_…`, `act_…`). Nunca interpretar o formato. |
| Auth de conta | `Authorization: Bearer <accessToken>` (JWT HS256, TTL 15 min) |
| Auth do Livro Web | token curto de partilha (`scope: "book"`), obtido em `/book/public/:shareId/unlock` |
| Auth de admin | `Authorization: Bearer <accessToken>` de utilizador com `role: "admin"` |
| Cabeçalhos de resposta | `X-API-Version: v1`, `X-Request-Id: <uuid>` (eco do pedido ou gerado) |
| Limite de corpo | 10 MiB (`MAX_BODY_BYTES`, configurável no servidor). Excedido → `413 payload_too_large`. |
| CORS | Origens permitidas por config `CORS_ORIGINS` (lista separada por vírgulas). Ver §9. |
| Erros | Sempre JSON no formato do §2; nunca HTML. |

### 1.1 Formato de erro (obrigatório)

```json
{
  "error": {
    "code": "invalid_credentials",
    "message": "Credenciais inválidas.",
    "details": {}
  }
}
```

- `code` é estável, em `snake_case`, para o cliente ramificar a lógica.
- `message` é texto em português, para mostrar ao utilizador se necessário.
- `details` é opcional (objeto; ex.: `currentVersion` num conflito).

### 1.2 Tabela de erros

| HTTP | `code` | Quando |
|---|---|---|
| 400 | `invalid_request` | JSON malformado, campos ausentes/inválidos, validação falhou |
| 401 | `unauthorized` | Token ausente, inválido ou expirado; refresh token inválido |
| 401 | `invalid_credentials` | Login/registo/unlock com credenciais erradas (não revela se o email existe) |
| 403 | `forbidden` | Autenticado mas sem permissão (ex.: não é admin) |
| 403 | `license_revoked` | Licença revogada |
| 404 | `not_found` | Recurso inexistente (inclui `share` inexistente) |
| 404 | `license_invalid` | Código de licença inválido (formato, assinatura ou inexistente) |
| 405 | `method_not_allowed` | Método HTTP não suportado nesta rota |
| 409 | `version_conflict` | `PUT /sync/snapshot` com `baseVersion` diferente da versão atual |
| 409 | `device_limit_reached` | Licença já atingiu `maxDevices` (ou já está noutro dispositivo) |
| 409 | `source_locked` | A fonte própria já foi aprovada ou rejeitada e não se altera |
| 409 | `book_locked` | O livro já está aprovado, ou o índice já tem capítulos escritos |
| 409 | `book_no_outline` | Ainda não há índice: os capítulos só se escrevem depois de o propor |
| 422 | `book_incomplete` | Aprovar um livro com capítulos por escrever (traz `details.capitulos`) |
| 503 | `books_unavailable` | Falta a chave do Gemini para escrever livros (§14) |
| 410 | `license_expired` | Licença expirada |
| 410 | `share_expired` | Credencial do Livro Web expirou ou foi revogada |
| 413 | `payload_too_large` | Corpo acima de `MAX_BODY_BYTES`, ou `ciphertext` acima de 8 MiB |
| 415 | `unsupported_media_type` | `Content-Type` diferente de `application/json` em pedidos com corpo |
| 422 | `validation_error` | Campos presentes mas com valores não aceites (tamanho, formato) — `details.fields` lista os campos |
| 422 | `source_extraction_failed` | A página ou o documento não deu texto legível (ex.: início de sessão, PDF digitalizado); a mensagem indica a alternativa de colar o texto à mão |
| 429 | `rate_limited` | Limite de pedidos excedido; resposta inclui `Retry-After: <segundos>` |
| 500 | `internal_error` | Erro inesperado do servidor (sem detalhes internos no corpo) |
| 502 | `provider_error` | Nenhuma das pesquisas externas da Vida Digital respondeu |
| 503 | `vida_unavailable` | Falta a chave da Tavily ou do Gemini no servidor — `details.missing` lista as que faltam |
| 504 | `provider_timeout` | Os serviços de pesquisa excederam o tempo de espera |

---

## 2. Saúde e versão

### `GET /api/v1/health`

Sem auth. Resposta `200`:

```json
{ "status": "ok", "service": "livro-vivo-server", "apiVersion": "v1", "appVersion": "2.0.0", "time": "2026-12-22T08:20:00.000Z" }
```

---

## 3. Autenticação de conta

Palavras-passe: **8–256 caracteres**, guardadas com **argon2id** (sem texto claro). O servidor nunca devolve a palavra-passe nem o hash. `email` é normalizado (trim + minúsculas) e tem de ter formato válido.

Tokens:

- **Access token**: JWT HS256. Claims: `sub` (userId), `role` (`user`|`admin`), `scope: "api"`, `typ: "access"`, `iat`, `exp` (+900 s). Assinado com `JWT_SECRET`.
- **Refresh token**: string opaca (64 hex). Guardado no servidor **só como SHA-256**. TTL 30 dias. **Rotação obrigatória**: cada uso emite um novo par e revoga o anterior. Guardar em armazenamento seguro/local; nunca o pôr em URLs.

### 3.1 `POST /api/v1/auth/register`

```json
{ "email": "ana@exemplo.ao", "password": "segredo-forte-123", "displayName": "Ana" }
```

`displayName` é opcional (2–80 caracteres).

Resposta `201`:

```json
{
  "user": { "id": "usr_01J…", "email": "ana@exemplo.ao", "displayName": "Ana", "role": "user", "createdAt": "2026-12-22T08:20:00.000Z" },
  "accessToken": "<jwt>",
  "expiresIn": 900,
  "refreshToken": "<64 hex>",
  "refreshExpiresAt": "2027-01-21T08:20:00.000Z"
}
```

Erros: `422 validation_error` (email ou palavra-passe inválidos; `details.fields` indica os campos em falta ou inválidos) e `409 email_taken` (o email já está registado). No login (§3.2), credenciais erradas respondem sempre `401 invalid_credentials`, independentemente de o email existir.

### 3.2 `POST /api/v1/auth/login`

```json
{ "email": "ana@exemplo.ao", "password": "segredo-forte-123" }
```

Resposta `200`: igual ao registo (`user`, `accessToken`, `expiresIn`, `refreshToken`, `refreshExpiresAt`).

Erro: `401 invalid_credentials` (email ou palavra-passe errados — mesma resposta nos dois casos).

### 3.3 `POST /api/v1/auth/refresh`

```json
{ "refreshToken": "<64 hex>" }
```

Resposta `200`: novo par `{ "accessToken", "expiresIn", "refreshToken", "refreshExpiresAt" }` (o refresh apresentado fica revogado; reutilização de um token revogado → `401 unauthorized` e revoga toda a família de refresh tokens do utilizador).

### 3.4 `POST /api/v1/auth/logout`

Auth: Bearer access token. Body `{ "refreshToken": "<64 hex>" }` (opcional; se ausente revoga todos os refresh tokens do utilizador).

Resposta `204` (sem corpo).

### 3.5 `GET /api/v1/auth/me`

Auth: Bearer. Resposta `200`:

```json
{
  "user": { "id": "usr_01J…", "email": "ana@exemplo.ao", "displayName": "Ana", "role": "user", "createdAt": "…" },
  "sync": { "version": 3, "updatedAt": "2026-12-22T08:18:12.000Z", "size": 148203 },
  "license": { "plan": "lifetime", "status": "active", "expiresAt": null, "activatedAt": "2026-12-22T08:11:00.000Z" }
}
```

`sync` é `null` se nunca houve snapshot; `license` é `null` se o utilizador nunca ativou uma.

---

## 4. Sync de snapshot cifrado ponta-a-ponta

**Modelo de confiança:** o cliente deriva uma chave de 256 bits a partir de uma *frase-passe de sincronização* (separada da palavra-passe da conta) com **PBKDF2-HMAC-SHA256**, 310 000 iterações, salt aleatório de 16 bytes. Cifra o JSON do estado com **AES-256-GCM**, IV aleatório de 12 bytes, tag de 16 bytes anexada ao ciphertext (`ciphertext = cifrado || tag`, prática Web Crypto). O servidor **não recebe** a chave nem a frase-passe: apenas valida formato e tamanho e guarda/entrega os campos opacos.

O JSON cifrado é escolha exclusiva do cliente (recomendado: o estado completo `state` versionado em `schemaVersion`). O servidor não interpreta. O snapshot é **um blob opaco versionado**: cada `PUT` bem-sucedido incrementa a versão no servidor; nunca há escrita parcial nem alteração de conteúdo no servidor.

### 4.1 `GET /api/v1/sync/meta`

Auth: Bearer. Resposta `200`:

```json
{ "meta": { "version": 3, "updatedAt": "2026-12-22T08:18:12.000Z", "size": 148203 } }
```

Se nunca houve snapshot: `{ "meta": null }` (`200`). Útil para decidir se vale a pena descarregar o snapshot.

### 4.2 `GET /api/v1/sync/snapshot`

Auth: Bearer. Resposta `200`:

```json
{
  "snapshot": {
    "version": 3,
    "updatedAt": "2026-12-22T08:18:12.000Z",
    "alg": "AES-256-GCM",
    "kdf": { "algorithm": "PBKDF2-HMAC-SHA256", "iterations": 310000, "salt": "<b64 16 bytes>" },
    "iv": "<b64 12 bytes>",
    "ciphertext": "<b64>",
    "deviceId": "dev_ab12…"
  }
}
```

Sem snapshot: `{ "snapshot": null }` (`200`).

### 4.3 `PUT /api/v1/sync/snapshot`

Auth: Bearer. Body:

```json
{
  "baseVersion": 3,
  "alg": "AES-256-GCM",
  "kdf": { "algorithm": "PBKDF2-HMAC-SHA256", "iterations": 310000, "salt": "<b64 16 bytes>" },
  "iv": "<b64 12 bytes>",
  "ciphertext": "<b64>",
  "deviceId": "dev_ab12…"
}
```

Regras:

- `baseVersion` é a versão que o cliente tinha quando começou a editar: `0`/`null` quando ainda não existe snapshot local remoto. `PUT` com `baseVersion` igual à versão atual (ou `0`/`null` se não existe) grava e passa a versão `atual + 1`.
- Se `baseVersion` não corresponder → **`409 version_conflict`** com `details: { "currentVersion": 3, "updatedAt": "…" }`. O cliente deve então fazer `GET /sync/snapshot`, decifrar, **fundir registo a registo** (ver §4.6), e reenviar com a versão atual como `baseVersion`.
- Validação (⇒ `422 validation_error`): `alg === "AES-256-GCM"`; `kdf.algorithm === "PBKDF2-HMAC-SHA256"`; `kdf.iterations` inteiro ≥ 100 000; `salt` Base64 de ≥ 16 bytes; `iv` Base64 de 12 bytes; `ciphertext` Base64, ≤ 8 MiB (após descodificar), mínimo 17 bytes; `deviceId` string 1–64 (opcional).
- Conteúdo é opaco: o servidor não tenta descodificar nem validar JSON lá dentro.

Resposta `200`:

```json
{ "version": 4, "updatedAt": "2026-12-22T08:30:00.000Z", "size": 148210 }
```

### 4.4 `DELETE /api/v1/sync/snapshot`

Auth: Bearer. Apaga o snapshot remoto do utilizador (irreversível; os dados locais não são tocados). Resposta `204`. Eliminações de registos individuais **não** usam este endpoint: são tombstones dentro do payload cifrado (§4.6).

### 4.5 Sequência recomendada para o adapter do cliente

1. `GET /sync/meta` → se `meta.version === local.knownRemoteVersion` e `updatedAt` igual, nada a fazer.
2. `GET /sync/snapshot` → descarregar, derivar chave (PBKDF2 com `kdf.salt`/`kdf.iterations`), decifrar AES-GCM; em erro de decifração → chave errada (mostrar "frase-passe de sincronização incorreta").
3. Para enviar: cifrar estado atual → `PUT` com `baseVersion = versão remota conhecida`.
4. `409` → resolver conflito e repetir uma vez; `401` → tentar `POST /auth/refresh` uma vez e repetir; falha de rede → manter em fila local e tentar mais tarde (a app continua 100 % funcional offline).
5. Sem rede ou servidor não configurado → o modo online fica inativo sem erros visíveis; nunca bloquear a UI.

### 4.6 Fusão no cliente e tombstones (normativo para o adapter)

O servidor só compara versões; a fusão é toda no cliente, sobre o estado decifrado:

- O estado cifrado contém registos com `id` (UUID estável), `updatedAt` (ISO-8601) e, quando apagados, `deleted: true` (tombstone com `deletedAt`). Os tombstones são mantidos no payload durante pelo menos 90 dias antes de poderem ser compactados; **nunca** se remove um registo sem deixar tombstone.
- Ao receber `409 version_conflict`: `GET /sync/snapshot` → decifrar → para cada `id`, escolher o registo com `updatedAt` mais recente; em empate exato, escolha determinística pelo `id` (ordem lexicográfica do JSON canónico). Um tombstone mais recente vence o registo vivo; um registo vivo mais recente vence o tombstone. Registos só presentes de um lado são mantidos. Nenhuma versão é descartada em silêncio: se o `updatedAt` empatar com conteúdo diferente, conserva-se o do remoto e registra-se um aviso local de conflito.
- O resultado da fusão é cifrado de novo e enviado com `PUT` e `baseVersion = currentVersion` do `409`; em novo `409` (outro dispositivo escreveu entretanto) repetir o ciclo, no máximo 5 vezes, e depois deixar em fila local.
- Chaves de cifra: o sync usa uma chave derivada apenas da *frase-passe de sincronização* (§4), nunca a palavra-passe da conta nem a palavra-passe do envelope.

---

## 5. Licença

**Regra de ouro:** a licença **nunca tranca dados locais**. Sem licença ou sem rede, memórias, livro, envelopes selados e exportação continuam 100 % funcionais. A licença serve para o estado `verified`, revogação e funcionalidades online.

### 5.0 Formato do código (assinado Ed25519)

```
LV2.<payload_b64url>.<assinatura_b64url>
```

- `payload_b64url`: JSON compacto em UTF-8, Base64url sem padding (RFC 4648 §5), com as chaves por esta ordem:
  ```json
  {"v":1,"id":"lic_01J…","plan":"lifetime","iat":1797924000,"exp":null,"maxDevices":2}
  ```
  - `v`: versão do formato (`1`); `id`: id da licença; `plan`: `lifetime` | `annual` | `trial`; `iat`: emissão em segundos Unix; `exp`: expiração em segundos Unix ou `null`; `maxDevices`: 1–10. **Sem dados pessoais** no payload (nome/email ficam só na BD do servidor).
- `assinatura_b64url`: assinatura **Ed25519** (64 bytes) sobre os bytes UTF-8 de `"LV2." + payload_b64url`, com a chave privada do servidor.
- `GET /api/v1/license/public-key` (sem auth) devolve a chave pública para verificação offline:
  ```json
  {
    "algorithm": "Ed25519",
    "keyId": "lv2-lic-2026-01",
    "format": "raw-32-bytes-base64",
    "publicKey": "<32 bytes em Base64 padrão>",
    "jwk": { "kty": "OKP", "crv": "Ed25519", "x": "<base64url sem padding>", "kid": "lv2-lic-2026-01" }
  }
  ```
  A chave pública correspondente é fixada no cliente (ficheiro de configuração do build). A chave privada nunca sai do servidor (env `LICENSE_PRIVATE_KEY` ou ficheiro `LICENSE_PRIVATE_KEY_PATH`).
- Verificação offline no cliente: separar os 3 segmentos → descodificar payload e assinatura → `Ed25519.verify(publicKey, "LV2."+payload_b64url, assinatura)` → `payload.v === 1` → `payload.exp` ausente ou futuro. Se qualquer passo falhar, o código é rejeitado; nunca se fabrica estado válido localmente.

### 5.1 `POST /api/v1/license/verify`

Sem auth de conta (a app portátil também valida licenças). Body:

```json
{ "licenseCode": "LV2.eyJ2Ijox….<assinatura>", "deviceId": "dev_ab12…", "deviceName": "PC da Ana" }
```

Comportamento:

1. Valida o formato e verifica a assinatura Ed25519 com a chave do servidor; se inválido → `404 license_invalid` (mesma resposta para formato, assinatura ou id inexistente).
2. Carrega a licença pelo `payload.id`; verifica `status` (`revoked` → `403 license_revoked`; expirada na BD ou `payload.exp` no passado → `410 license_expired`).
3. Associa o dispositivo se ainda não estiver associado (primeira verificação), respeitando `maxDevices` (cheio → `409 device_limit_reached`); atualiza `lastSeenAt`. Idempotente para o mesmo `deviceId`.

Resposta `200`:

```json
{
  "valid": true,
  "license": {
    "id": "lic_01J…",
    "plan": "lifetime",
    "status": "active",
    "expiresAt": null,
    "activatedAt": "2026-12-22T08:11:00.000Z",
    "deviceId": "dev_ab12…",
    "maxDevices": 2,
    "seatsUsed": 1
  },
  "serverTime": "2026-12-22T08:20:00.000Z"
}
```

Erros: `404 license_invalid`, `403 license_revoked`, `410 license_expired`, `409 device_limit_reached` (com `details.seatsUsed`, `details.maxDevices`), `422 validation_error` (campos ausentes/`licenseCode` com mais de 1024 chars/`deviceId` inválido).

### 5.2 Estado offline e revogação

- O cliente guarda o último resultado verificado (código + payload + `deviceId` + data) e aceita-o offline até 30 dias, mostrando "verificado (última validação em …)". Se o código tiver `exp` no passado, expira offline na mesma.
- Na ligação seguinte à rede, o cliente repete `POST /license/verify`; uma licença revogada passa a `revoked` localmente para o estado `verified`. **Continuam a funcionar**, mesmo revogadas ou sem licença: memórias, livro, envelopes selados e exportação.
- O cliente verifica sempre a assinatura offline primeiro; a chamada ao servidor só acrescenta estado de ativação/revogação.

---

## 6. Administração de licenças

Todas as rotas exigem Bearer de utilizador com `role: "admin"`. Não-admin → `403 forbidden`. O primeiro admin é criado por variáveis de ambiente (`ADMIN_EMAIL` + `ADMIN_PASSWORD`) no arranque, ou por CLI: `npm run admin:create -- --email a@b.c --password '…'`.

### 6.1 `POST /api/v1/admin/licenses`

```json
{ "plan": "lifetime", "maxDevices": 2, "expiresAt": null, "customerName": "Ana", "customerEmail": "ana@exemplo.ao", "count": 1 }
```

- `plan`: `"lifetime"` | `"annual"` | `"trial"`.
- `maxDevices`: inteiro 1–10 (default 2).
- `count`: 1–100 (default 1) — gera vários códigos de uma vez (lote).
- `expiresAt`: ISO-8601 ou `null` (obrigatório quando `plan !== "lifetime"`; para `lifetime` deve ser `null`).
- Cada licença gera um **código assinado Ed25519** (§5.0) com o respetivo `id` no payload; o código completo só é devolvido nesta resposta.

Resposta `201`:

```json
{
  "licenses": [
    { "id": "lic_01J…", "code": "LV2.eyJ2Ijox….<assinatura>", "keyPrefix": "LV2.eyJ2Ijox", "plan": "lifetime", "status": "active",
      "maxDevices": 2, "seatsUsed": 0, "expiresAt": null, "customerName": "Ana", "customerEmail": "ana@exemplo.ao", "createdAt": "…" }
  ]
}
```

⚠️ `code` (o código assinado completo) só é devolvido nesta resposta; a BD guarda apenas `id`, `keyPrefix` e metadados — o código pode ser re-emitido a partir da BD assinando de novo (mesmo `id`, `plan`, `exp`, `maxDevices`), portanto mantém-se recuperável pelo admin se a chave privada existir. Não expor a chave privada.

### 6.2 `GET /api/v1/admin/licenses`

Query: `?status=active|revoked|expired&q=<prefixo/email>&limit=50&offset=0` (limit ≤ 200).

Resposta `200`: `{ "licenses": [ { …sem `code`… } ], "total": 12, "limit": 50, "offset": 0 }`

### 6.3 `GET /api/v1/admin/licenses/:id`

Resposta `200`: `{ "license": {…}, "activations": [ { "id": "act_…", "deviceId": "dev_…", "deviceName": "PC da Ana", "activatedAt": "…", "lastSeenAt": "…" } ] }`

### 6.4 `PATCH /api/v1/admin/licenses/:id`

Body (qualquer subconjunto): `{ "status": "revoked" | "active", "maxDevices": 3, "expiresAt": "2027-12-31T00:00:00.000Z" | null, "plan": "annual", "customerName": "…", "customerEmail": "…" }`.

Resposta `200`: `{ "license": {…} }`.

### 6.5 `DELETE /api/v1/admin/licenses/:id/activations/:deviceId`

Liberta um lugar (o dispositivo terá de se ativar de novo). Resposta `204`.

### 6.6 `POST /api/v1/admin/licenses/:id/reissue-code`

Re-emite o código assinado Ed25519 para uma licença existente (mesmo `id`, `plan`, `exp`, `maxDevices` atuais). Resposta `200`: `{ "license": { …com `code`… } }`.

### 6.7 `DELETE /api/v1/admin/licenses/:id`

Revoga a licença (`status: "revoked"`; não apaga historicamente). Resposta `204`.

### 6.8 `GET /api/v1/admin/stats`

Resposta `200`:

```json
{ "users": 42, "licenses": { "total": 50, "active": 45, "revoked": 5 }, "activations": 61, "snapshots": 30, "shares": { "active": 3, "expired": 8 }, "storageBytes": 4200000 }
```

---

## 7. Livro Web público (read-only, credenciais temporárias)

O proprietário (autenticado com Bearer) cria uma **partilha** com: rótulo (ex.: "Tio João"), as secções publicadas, o título, e a data/hora de expiração. O cliente envia o **conteúdo já renderizado/sanitizado** das secções escolhidas (JSON da estrutura do livro — ver §7.1); o servidor guarda-o e serve-o apenas a quem tiver as credenciais dessa partilha, até expirar.

> Nota de privacidade (normativa): o snapshot de sync é E2E (o servidor não vê). O Livro Web é uma **publicação explícita** do proprietário — o servidor guarda o conteúdo publicado, em claro, porque tem de o servir. Só é publicado o que o proprietário escolher; o cliente deve avisar isso na UI.

### 7.1 `POST /api/v1/book/shares` (proprietário, Bearer do §3)

```json
{
  "label": "Tio João",
  "title": "O Livro Vivo de Ana",
  "expiresAt": "2026-12-29T23:59:59.000Z",
  "sections": [
    { "id": "familia", "title": "Família", "blocks": [ { "type": "paragraph", "text": "…" } ] }
  ]
}
```

- `expiresAt`: obrigatório, ISO-8601 no futuro, máximo 365 dias à frente.
- `sections`: array (1–40). Cada secção: `id` (string 1–64), `title` (1–120), `blocks` (array de objetos JSON; texto limitado a 1 MiB no total). O servidor guarda como JSON, **não interpreta HTML**; nunca é servido como HTML.
- Credenciais: o servidor gera `username` (ex.: `leitor-a1b2`) e uma `password` aleatória (20 caracteres, exibida **uma única vez**). O proprietário pode opcionalmente fornecer `"password"` (8–128 chars) no pedido.
- `maxUnlocks` opcional (1–1000) limita o número de aberturas (útil como "acesso temporário").

Resposta `201`:

```json
{
  "share": {
    "id": "sh_01J…",
    "label": "Tio João",
    "title": "O Livro Vivo de Ana",
    "username": "leitor-a1b2",
    "password": "Xy7k-…",
    "url": "https://api.exemplo.ao/book/sh_01J…",
    "sections": ["familia"],
    "expiresAt": "2026-12-29T23:59:59.000Z",
    "maxUnlocks": null,
    "unlockCount": 0,
    "createdAt": "2026-12-22T08:20:00.000Z",
    "revokedAt": null
  }
}
```

⚠️ `password` só aparece nesta resposta. Guardar só no registo local do proprietário se este quisrer.

### 7.2 `GET /api/v1/book/shares` (proprietário)

Resposta `200`: `{ "shares": [ {…sem `password`…} ] }` (ordenadas por `createdAt` desc).

### 7.3 `PATCH /api/v1/book/shares/:id` (proprietário)

Body: `{ "expiresAt": "…" , "label": "…", "maxUnlocks": 5 }` (qualquer subconjunto). Resposta `200`: `{ "share": {…} }`.

### 7.4 `DELETE /api/v1/book/shares/:id` (proprietário)

Revoga imediatamente a partilha (sessões abertas deixam de funcionar). Resposta `204`.

### 7.5 `POST /api/v1/book/public/:shareId/unlock`

Sem auth. Body: `{ "username": "leitor-a1b2", "password": "Xy7k-…" }`.

Resposta `200`:

```json
{ "token": "<jwt scope=book>", "tokenType": "Bearer", "expiresAt": "2026-12-22T08:50:00.000Z", "expiresIn": 1800 }
```

- O token expira em 30 min **ou** na expiração da partilha (o que for mais cedo).
- Erros: `404 not_found` (partilha inexistente), `410 share_expired` (expirada/revogada/limite de aberturas atingido), `401 invalid_credentials`, `429 rate_limited` (5 tentativas falhadas/minuto por IP + partilha).

### 7.6 `GET /api/v1/book/public/:shareId/content`

Auth: `Authorization: Bearer <token scope=book>` (só para essa partilha).

Resposta `200`:

```json
{
  "book": {
    "title": "O Livro Vivo de Ana",
    "sections": [ { "id": "familia", "title": "Família", "blocks": [ { "type": "paragraph", "text": "…" } ] } ],
    "readOnly": true,
    "generatedAt": "2026-12-22T08:20:00.000Z",
    "expiresAt": "2026-12-29T23:59:59.000Z"
  }
}
```

Cabeçalhos da resposta: `Cache-Control: no-store`, `X-Robots-Tag: noindex, nofollow`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`.

Erros: `401 unauthorized` (token inválido/scope errado), `410 share_expired`.

### 7.7 Página do leitor: `GET /book/:shareId` (HTML)

Página mínima estática servida pelo servidor (não é JSON): pede utilizador + palavra-passe → `unlock` → `content` → mostra as secções em read-only (`user-select: none`, sem botões de download/impressão, `@media print { display:none }`, listener que bloqueia Ctrl/Cmd+P/S). Honestidade: nenhuma página consegue impedir uma captura de ecrã; o servidor também aplica CSP restritiva.

---

## 8. Rate limiting

Por IP (e, onde indicado, por chave), janela deslizante em memória no processo (reinicia com o servidor):

| Rota | Limite |
|---|---|
| `POST /auth/register` | 5 / 15 min / IP |
| `POST /auth/login` | 10 / 15 min / IP + 5 / 15 min / email |
| `POST /auth/refresh` | 30 / 15 min / IP |
| `POST /license/verify` | 20 / 15 min / IP; 10 / 15 min / código de licença |
| `POST /book/public/:id/unlock` | 5 / 5 min / IP + partilha |
| `POST /vida/search` | 6 / 15 min / utilizador (cada pesquisa gasta 4 chamadas à Tavily e 1 ao Gemini) |
| `POST /vida/sources` | 10 / 60 min / utilizador (cada fonte gasta 1 extração e 1 proposta) |
| `POST /books/:id/outline`, `POST /books/:id/chapters/:n/generate` e `POST /books/:id/chapters/:n/improve` | 5 / 60 min / utilizador (o mesmo limite para as três: cada uma é uma escrita completa do Gemini) |
| Restantes rotas autenticadas | 300 / min / utilizador (600 / min / IP) |
| Rotas públicas de leitura (`health`, `book/public/:id/content`) | 120 / min / IP |

Resposta quando excedido: `429` com corpo de erro normal (`code: "rate_limited"`) e cabeçalho `Retry-After: <segundos>`. `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset` são enviados quando aplicável.

---

## 9. CORS e cabeçalhos

- Origens por omissão em desenvolvimento/desktop: `http://localhost:8099`, `http://127.0.0.1:8099`, `https://tauri.localhost`, `http://tauri.localhost`, `tauri://localhost` — configurável em `CORS_ORIGINS`.
- Origem `null` (`file://`) **não** é suportada por omissão: o build IIFE de ficheiro único corre sem sync e sem PWA (limitação documentada); o modo portátil suportado é o executável Tauri, cuja origem está na lista acima.
- `Access-Control-Allow-Headers: Authorization, Content-Type, X-Request-Id`; `Access-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE, OPTIONS`; `Access-Control-Max-Age: 600`; `Vary: Origin`.
- Cabeçalhos de segurança em todas as respostas: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Strict-Transport-Security` quando atrás de HTTPS (`TRUST_PROXY=1` / reverse proxy).

---

## 10. Versão e compatibilidade

- Versão na rota (`/api/v1`). Mudanças **compatíveis** (novos campos opcionais, novos códigos de erro) não mudam a versão; o cliente ignora campos desconhecidos e trata códigos de erro desconhecidos como erro genérico.
- Mudanças **incompatíveis** criam `/api/v2`. O servidor responde a `/api/v1` durante pelo menos uma versão minor.
- O cliente deve enviar `X-Client-Version: livro-vivo-app/2.0.0` (opcional; apenas registado para diagnóstico).
- `GET /api/v1/health` devolve `apiVersion` e `appVersion`; o cliente pode detetá-lo no arranque do modo online.

## 11. Configuração do servidor (variáveis de ambiente)

Ver `server/.env.example` e `server/README.md` — resumo: `PORT` (8787), `HOST` (0.0.0.0), `DB_PATH` (`./data/livro-vivo.sqlite`), `JWT_SECRET` (obrigatório, ≥ 32 chars), `ADMIN_EMAIL`/`ADMIN_PASSWORD` (bootstrap), `CORS_ORIGINS`, `MAX_BODY_BYTES`, `TRUST_PROXY`, `RATE_LIMIT_DISABLED` (só testes), `LICENSE_PRIVATE_KEY` ou `LICENSE_PRIVATE_KEY_PATH` (chave Ed25519; gerada automaticamente em `data/keys/` se ausente em desenvolvimento), `LICENSE_KEY_ID`. Vida Digital (§12–§13): `TAVILY_API_KEY`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `VIDA_TAVILY_TIMEOUT_MS`, `VIDA_GEMINI_TIMEOUT_MS`, `VIDA_MAX_FINDINGS`, `VIDA_EXTRACT_TIMEOUT_MS`, `VIDA_MAX_SOURCE_CHARS`, `VIDA_MAX_DOCUMENT_BYTES`, `VIDA_GEMINI_SOURCE_CHARS`. Livros (§14): `BOOK_GEMINI_TIMEOUT_MS` (45 000), `BOOK_MAX_MATERIAL_CHARS` (40 000), `BOOK_MAX_CHAPTER_WORDS` (2500).

---

---

## 12. Vida Digital — pesquisa do nome

Módulo §2.11/T7 da especificação. O utilizador escreve o nome completo (e, se quiser, um contexto), o servidor procura o nome em quatro frentes, triagem com o Gemini separa homónimos e resume, e os achados ficam guardados para o utilizador marcar.

**Fornecedores.** Pesquisa: [Tavily](https://tavily.com) (`TAVILY_API_KEY`). Triagem: Gemini (`GEMINI_API_KEY`, modelo em `GEMINI_MODEL`). **Sem as duas chaves a rota responde `503 vida_unavailable` com `details.missing`** — o servidor nunca inventa resultados. Se só a triagem falhar, a pesquisa é gravada com `status: "parcial"` e os resumos são apenas o trecho devolvido pela pesquisa.

**Homónimos.** Quando a triagem conclui que um resultado é provavelmente outra pessoa com o mesmo nome, o achado **não é removido**: entra na lista com o resumo começado por `Provável homónimo —` e sem veredicto, para o utilizador o poder verificar e marcar como falso. Por isso `discarded` é sempre `0` (mantém-se o campo por compatibilidade).

**Limites.** Até 60 achados por pesquisa (`VIDA_MAX_FINDINGS`), 6 pesquisas por 15 minutos por utilizador, 15 s de espera por chamada à Tavily (`VIDA_TAVILY_TIMEOUT_MS`) e 25 s ao Gemini (`VIDA_GEMINI_TIMEOUT_MS`; em produção convém 45 s — o modelo `gemini-3-flash-preview` demora ~12 s com 26 achados). Só se guardam endereços `http(s)` — `javascript:`, `data:` e afins são descartados. Nunca se guarda conteúdo de perfis privados: o que entra é o resultado público que o fornecedor devolveu.

**Frentes.** `perfil` (domínios de redes sociais e currículos), `noticia` (`topic: news`), `publicacao` (artigos, entrevistas, livros, prémios) e `imagem` (fotografias com descrição). Resultados repetidos (mesmo endereço, ou mesmo título no mesmo domínio) são fundidos antes da triagem.

### 12.1 `POST /api/v1/vida/search` (autenticado)

```json
{ "fullName": "Ana Silva", "context": "arquitecta, Luanda, nascida em 1970" }
```

- `fullName`: 2–120 caracteres (obrigatório). `context`: até 300 caracteres (opcional).

`201`:

```json
{
  "search": {
    "id": "vs_…",
    "fullName": "Ana Silva",
    "context": "arquitecta, Luanda",
    "status": "pronta",
    "summary": "Duas frases sobre o conjunto dos resultados.",
    "createdAt": "2026-12-24T21:50:00.000Z",
    "counts": { "total": 24, "porMarcar": 24, "verdadeiro": 0, "especulacao": 0, "falso": 0 }
  },
  "findings": [
    {
      "id": "vf_…",
      "searchId": "vs_…",
      "tipo": "perfil",
      "titulo": "Ana Silva — Arquitecta",
      "url": "https://www.linkedin.com/in/anasilva",
      "fonte": "LinkedIn",
      "dominio": "linkedin.com",
      "dataPublicacao": "2025-03-04T10:00:00.000Z",
      "resumo": "Perfil profissional de Ana Silva no LinkedIn.",
      "imagemUrl": "",
      "veredicto": "",
      "marcadoEm": ""
    }
  ],
  "discarded": 3,
  "failed": []
}
```

- `status`: `pronta` (tudo correu), `parcial` (alguma frente ou a triagem falhou; `failed` diz quais: `perfis`, `noticias`, `publicacoes`, `imagens`, `triagem`) ou `vazio` (nenhum achado).
- `discarded`: resultados que a triagem considerou serem de outra pessoa com o mesmo nome. Não são guardados.
- `tipo`: `perfil` | `noticia` | `publicacao` | `imagem`. `veredicto`: `""` (por marcar) | `verdadeiro` | `especulacao` | `falso`.
- Erros: `503 vida_unavailable` (faltam chaves), `502 provider_error` (nenhuma frente respondeu, nada é gravado), `504 provider_timeout`, `422 validation_error`, `429 rate_limited`.

### 12.2 `GET /api/v1/vida/searches` (autenticado)

`200`: `{ "searches": [ … ] }` — as 50 pesquisas mais recentes do utilizador, cada uma no formato de `search` acima (com `counts`).
As contagens por veredicto vêm do servidor; o cliente pode recalculá-las a partir dos achados.

### 12.3 `GET /api/v1/vida/searches/:id` (autenticado)

`200`: `{ "search": { … }, "findings": [ … ] }`. `404 not_found` se a pesquisa não existir ou for de outro utilizador.

### 12.4 `PATCH /api/v1/vida/findings/:id` (autenticado)

```json
{ "veredicto": "verdadeiro" }
```

- `veredicto`: `verdadeiro` | `especulacao` | `falso` | `""` (limpa a marcação). O servidor preenche `marcadoEm` (ou `""` ao limpar).

`200`: `{ "finding": { … } }`. `404 not_found` se o achado não existir ou pertencer a outro utilizador. `422 validation_error` para outro valor.

### 12.5 `DELETE /api/v1/vida/searches/:id` (autenticado)

`204` sem corpo; os achados dessa pesquisa são apagados em cascata. `404 not_found` se não existir ou for de outro utilizador.

### 12.6 Persistência

Tabelas `vida_searches` (id, user_id, full_name, contexto, criada_em, estado, resumo) e `vida_findings` (id, search_id, tipo, titulo, url, fonte, dominio, data_publicacao, resumo, imagem_url, veredicto, marcado_em), criadas no arranque (`applySchema`). A pesquisa guardada no servidor é texto simples (não passa pela cifra do sync): é conteúdo público da internet, não memória do livro. No cliente, os mesmos achados são guardados no IndexedDB (coleções `vidaSearches` e `vidaFindings`) e viajam no snapshot cifrado do §4.

---

## 13. Vida Digital — fontes próprias

Segunda fase do módulo §2.11/T7. Além da pesquisa automática (§12), o utilizador acrescenta fontes suas e o sistema transforma-as numa proposta de narrativa. **Nada entra na história sem aprovação explícita.**

**Três formas e o texto colado.**

| `tipo` | Entrada | Extração |
|---|---|---|
| `perfil` | link público de perfil social | Tavily `/extract` |
| `artigo` | link de artigo de autoria | Tavily `/extract` |
| `documento` | upload de PDF, DOCX ou TXT (imagens ficam para depois) | `pdf-parse` / `mammoth` / UTF-8 |
| `texto` | texto colado à mão | nenhuma (é já o texto) |

O texto colado existe também como alternativa quando a extração falha: uma página atrás de início de sessão (Facebook/Instagram/LinkedIn privados, por exemplo) é recusada com `422 source_extraction_failed` e uma mensagem que indica copiar o texto e colá-lo à mão. Uma página que devolva menos de 200 caracteres é tratada como ilegível.

**Proposta.** Para cada fonte o Gemini propõe `titulo`, `narrativa` (4 a 8 frases, primeira pessoa, pt-PT, só com o que o texto sustenta), `factos` (`datas`, `pessoas`, `lugares`, `temas`) e `etapa` (`infantil`, `adolescente`, `juventude`, `adulto`, `maturidade`). Estados: `proposta` → `aprovada` | `rejeitada`. O utilizador pode corrigir título, narrativa, factos e etapa enquanto a fonte está `proposta`; **a versão dele é a final e o servidor não a reescreve**. Aprovar cria uma memória normal do livro, com `source` igual ao URL ou ao nome do documento; rejeitar arquiva a fonte fora da história.

**Limites.** Só `http(s)`; 10 MB por documento (`VIDA_MAX_DOCUMENT_BYTES`); 200 000 caracteres extraídos (`VIDA_MAX_SOURCE_CHARS`, o excesso é cortado); 10 fontes por hora por utilizador (§8); 20 s de extração (`VIDA_EXTRACT_TIMEOUT_MS`) e 25 s de proposta (`VIDA_GEMINI_TIMEOUT_MS`). O texto extraído é guardado no servidor (texto simples, uma linha por fonte) **só** para esta funcionalidade, **só** é enviado ao Gemini para gerar a proposta, e é apagado quando a fonte é apagada. Os documentos nunca são guardados: extrai-se o texto e o ficheiro é descartado.

**Chaves.** As mesmas do §12: `TAVILY_API_KEY` (só para links) e `GEMINI_API_KEY`. Sem elas a rota responde `503 vida_unavailable` com `details.missing`. A falha do Gemini **não grava fonte nenhuma** — o pedido responde `502 provider_error` (ou `504 provider_timeout`) e o utilizador tenta outra vez.

**Corpo do pedido de criação.** Esta rota aceita um corpo até ~13,4 MiB (o base64 de um documento de 10 MiB), mesmo com `MAX_BODY_BYTES` a 10 MiB nas restantes rotas. O documento viaja em base64 no campo `conteudo`; `mime` pode vir vazio e o formato é então decidido pela extensão de `nome`.

### 13.1 `POST /api/v1/vida/sources` (autenticado)

Link:

```json
{ "tipo": "artigo", "url": "https://revista.exemplo.ao/ana-silva-2019" }
```

Documento:

```json
{ "tipo": "documento", "nome": "memorias.pdf", "mime": "application/pdf", "conteudo": "<base64>" }
```

Texto colado:

```json
{ "tipo": "texto", "nome": "Notas antigas", "texto": "Texto com pelo menos 40 caracteres…" }
```

- `tipo`: `perfil` | `artigo` | `documento` | `texto`. `url`: 1–2048 caracteres, só `http(s)`. `nome`: até 200. `texto`: 1–200 000. `conteudo`: base64 até 10 MiB.

`201`:

```json
{
  "source": {
    "id": "vsr_…",
    "tipo": "artigo",
    "titulo": "O primeiro artigo publicado",
    "url": "https://revista.exemplo.ao/ana-silva-2019",
    "nome": "",
    "mime": "",
    "estado": "proposta",
    "etapa": "juventude",
    "narrativa": "Publiquei o meu primeiro artigo em 2019…",
    "factos": {
      "datas": ["2019-05-01"],
      "pessoas": ["Ana Silva"],
      "lugares": ["Luanda"],
      "temas": ["arquitectura"]
    },
    "caracteres": 4200,
    "preview": "A Ana publicou…",
    "criadaEm": "2026-12-24T22:00:00.000Z",
    "atualizadaEm": "2026-12-24T22:00:00.000Z",
    "aprovadaEm": ""
  }
}
```

- `preview` são os primeiros 280 caracteres do texto; o texto completo só sai no detalhe (`13.3`).
- Erros: `422 validation_error`, `422 source_extraction_failed` (com a alternativa de colar), `413 payload_too_large` (documento acima de 10 MiB), `503 vida_unavailable`, `502 provider_error`, `504 provider_timeout`, `429 rate_limited`.

### 13.2 `GET /api/v1/vida/sources` (autenticado)

`200`: `{ "sources": [ … ] }` — as 50 fontes mais recentes do utilizador, cada uma no formato acima (sem `texto`).

### 13.3 `GET /api/v1/vida/sources/:id` (autenticado)

`200`: `{ "source": { … , "texto": "…" } }`. `404 not_found` se a fonte não existir ou for de outro utilizador.

### 13.4 `PATCH /api/v1/vida/sources/:id` (autenticado)

Só enquanto `estado` é `proposta`. Campos todos opcionais, mas se vierem têm de ser válidos:

```json
{
  "titulo": "O recorte do jornal",
  "narrativa": "Corrigi esta memória à mão…",
  "etapa": "juventude",
  "factos": { "datas": ["2019-05-01"], "pessoas": ["Ana Silva", "Tio Zé"], "lugares": ["Luanda"], "temas": [] }
}
```

- `titulo`: 1–200. `narrativa`: 40–20 000. `etapa`: uma das cinco. `factos`: listas de textos (até 20 por lista, sem duplicados).

`200`: `{ "source": { … } }`. `409 source_locked` se a fonte já foi aprovada ou rejeitada. `422 validation_error` para valores inválidos.

### 13.5 `POST /api/v1/vida/sources/:id/approve` (autenticado)

Sem corpo. Marca a fonte `aprovada` e devolve a memória que o cliente grava no livro:

`200`:

```json
{
  "source": { "…": "…", "estado": "aprovada", "aprovadaEm": "2026-12-24T22:05:00.000Z" },
  "memoria": {
    "id": "m_vsr_…",
    "stage": "juventude",
    "title": "O recorte do jornal",
    "narrative": "Corrigi esta memória à mão…",
    "people": "Ana Silva, Tio Zé",
    "place": "Luanda",
    "bens": "",
    "emotions": [],
    "date": "2019-05-01T00:00:00.000Z",
    "source": "https://revista.exemplo.ao/ana-silva-2019"
  }
}
```

- `id` deriva da fonte (`m_<id>`): aprovar outra vez ou em dois dispositivos grava a mesma memória, nunca duplica.
- `date` é a primeira data dos factos que se consiga ler; sem datas, é a data de criação da fonte. `source` é o URL ou, nos documentos e no texto colado, o `nome`.
- `409 source_locked` se a fonte já foi decidida. `404 not_found` se não existir ou for de outro utilizador.

### 13.6 `POST /api/v1/vida/sources/:id/reject` (autenticado)

Sem corpo. Marca `rejeitada`; a fonte fica arquivada e **não** cria memória. `200`: `{ "source": { … } }`. `409 source_locked` se já foi decidida.

### 13.7 `DELETE /api/v1/vida/sources/:id` (autenticado)

`204` sem corpo; o texto guardado é apagado com a linha. `404 not_found` se não existir ou for de outro utilizador. Uma memória já criada por aprovação **não** é apagada por isto — vive no livro, como qualquer memória.

### 13.8 Persistência

Tabela `vida_sources` (id, user_id, tipo, titulo, url, nome, mime, texto, caracteres, estado, etapa, narrativa, factos_json, criada_em, atualizada_em, aprovada_em), criada no arranque (`applySchema`). No cliente não há coleção nova: a lista vem sempre do servidor (esta funcionalidade precisa dele para extrair e propor) e a memória aprovada entra na coleção `memories`, que viaja no snapshot cifrado do §4.

## 14. Livros — editor com IA e 12 categorias

O módulo Livro deixa de ter capítulos fixos: o autor escolhe uma **categoria**, com público, tom e estrutura próprios, e o Gemini escreve o índice e cada capítulo a partir do acervo que já está no sistema (memórias, pessoas, bens e Vida Digital).

**Factos só do sistema.** O material que o modelo recebe vai no corpo do pedido e é o acervo do próprio autor (escolhido no assistente de criação). O servidor usa-o para o prompt e **não o grava**: as tabelas só guardam o livro, os capítulos e o texto que o Gemini escreveu. O que for inventado (cenas, diálogos) leva a marca `[ficção]` e o livro da categoria `ficcao-inspirada` é assinalado como ficção.

**Nada é publicado sem revisão.** O livro anda em `rascunho` → `em_edicao` → `aprovado`, e cada capítulo em `vazio` → `gerado` → `revisto` → `aprovado`. Só um livro `aprovado` pode ser exportado como final; a edição do autor é sempre a que fica.

### 14.1 `GET /api/v1/books/categories` (público)

`200`:

```json
{
  "categories": [
    {
      "id": "memorias-netos",
      "nome": "Memórias para os netos",
      "descricao": "A vida contada a crianças: como era o mundo quando cresceste…",
      "publico": "Netos e bisnetos, a partir dos 8 anos",
      "estrutura": [
        { "titulo": "A casa onde cresci", "proposito": "O lugar, os cheiros e as pessoas da infância." }
      ],
      "fontes": [
        { "id": "memorias", "nome": "Memórias" },
        { "id": "pessoas", "nome": "Pessoas" },
        { "id": "bens", "nome": "Bens" },
        { "id": "vida", "nome": "Vida Digital" }
      ],
      "privado": false,
      "ficcao": false
    }
  ]
}
```

As 12 categorias são: `memorias-netos`, `vida-profissional`, `diario-privado`, `vida-familiar`, `cartas-futuro`, `raizes-terra`, `valores-ensinamentos`, `cronologia-comentada`, `retratos-pessoas`, `ficcao-inspirada`, `viagens-lugares`, `album-ilustrado`. `privado: true` no `diario-privado` e nas `cartas-futuro` (§14.4); `ficcao: true` na `ficcao-inspirada`. O prompt de cada categoria fica no servidor e não sai nesta resposta.

### 14.2 `POST /api/v1/books` (autenticado)

```json
{
  "categoria": "memorias-netos",
  "titulo": "Para os meus netos",
  "publico": "Netos e bisnetos",
  "paginas": 60,
  "fontes": ["memorias", "pessoas"],
  "etapas": ["infantil", "adolescente"]
}
```

- `categoria`: uma das 12. `titulo`: 1–120. `publico`: 1–120 (por omissão, o da categoria). `paginas`: inteiro 10–400 (por omissão 40). `fontes`: subconjunto de `memorias`, `pessoas`, `bens`, `vida` (por omissão, as da categoria). `etapas`: até 5 etapas da vida para filtrar as memórias (por omissão, todas); o filtro é aplicado pelo cliente ao montar o material e fica gravado no livro.
- Criar **não** gasta geração: só o índice e os capítulos chamam o Gemini.

`201`: `{ "book": { … } }` com `estado: "rascunho"`, `privado`, `ficcao`, `fontes`, `etapas` e `capitulos: { total, escritos, palavras }`.

### 14.3 `GET /api/v1/books` e `GET /api/v1/books/:id` (autenticado)

`GET /books` → `200 { "books": [ … ] }` (50 mais recentes, sem capítulos, com contagens).
`GET /books/:id` → `200 { "book": { … }, "chapters": [ … ] }`:

```json
{
  "numero": 1,
  "titulo": "A casa do quintal",
  "resumo": "A infância na casa dos avós.",
  "texto": "A casa tinha um quintal comprido…",
  "palavras": 1840,
  "estado": "gerado",
  "ficcao": false,
  "temTexto": true,
  "atualizadoEm": "2026-12-24T23:10:00.000Z"
}
```

Num livro privado, os capítulos não trazem `titulo`, `resumo` nem `texto`; trazem `cifrado` (§14.4). `404 not_found` quando o livro não existe ou é de outro utilizador.

### 14.4 `POST /api/v1/books/:id/outline` (autenticado)

O Gemini propõe o índice. Corpo opcional:

```json
{ "material": { "memorias": [ … ], "pessoas": [ … ], "bens": [ … ], "vida": [ … ] } }
```

- `material.memorias[]`: `titulo`, `etapa`, `data`, `narrativa`, `pessoas`, `lugar`. `pessoas[]`: `nome`, `relacao`, `notas`. `bens[]`: `etiqueta`, `categoria`, `descricao`, `data`. `vida[]`: `titulo`, `fonte`, `resumo`, `url`. Até 150 itens por lista; o total é cortado em `BOOK_MAX_MATERIAL_CHARS`.

`200`:

```json
{
  "book": { "…": "…", "capitulos": { "total": 6, "escritos": 0, "palavras": 0 } },
  "chapters": [ { "numero": 1, "titulo": "A casa do quintal", "resumo": "…", "estado": "vazio" } ]
}
```

- O número de capítulos vem de `paginas` (≈ 6 páginas por capítulo), no mínimo 2 e no máximo **25**; o que o modelo devolver a mais é cortado.
- O índice só se propõe enquanto o livro não tem capítulos escritos (`409 book_locked` depois) e nunca num livro `aprovado`.
- Falhas do fornecedor: `502 provider_error` (índice ilegível), `504 provider_timeout`, `503 books_unavailable` (sem `GEMINI_API_KEY`). Nada é gravado quando falha.

**Livros privados.** O índice volta na resposta para o cliente o selar; no servidor os capítulos ficam com `titulo`, `resumo` e `texto` vazios. A geração de um capítulo devolve o texto na resposta com `"guardado": false` e o servidor guarda apenas `palavras` e o estado — o texto em claro nunca fica na base de dados. O cliente envia depois o envelope cifrado (`cifrado`) na edição (§14.7); é este envelope que o servidor guarda e devolve em `GET /books/:id`.

### 14.5 `POST /api/v1/books/:id/chapters/:n/generate` (autenticado)

Corpo opcional: `{ "material": { … }, "anterior": "último parágrafo do capítulo anterior", "titulo": "…", "resumo": "…" }`. `titulo`/`resumo` só são usados quando o capítulo é privado (no servidor não há títulos para ler).

`200`:

```json
{
  "book": { "…": "…", "estado": "em_edicao" },
  "chapter": {
    "numero": 1,
    "titulo": "A casa do quintal",
    "resumo": "…",
    "texto": "A casa tinha um quintal comprido…",
    "palavras": 1840,
    "estado": "gerado",
    "guardado": true,
    "truncado": false
  }
}
```

- Cada capítulo é escrito com as passagens do material mais próximas do título e do resumo; o resto do material não vai no prompt.
- Acima de `BOOK_MAX_CHAPTER_WORDS` (2500) o texto é cortado e `truncado: true`.
- Erros: `409 book_no_outline` (sem índice), `422` (capítulo fora de 1–25), `409 book_locked`, `429 rate_limited` (5 por hora, §8), `502`/`504`/`503` como no §14.4.

### 14.6 `POST /api/v1/books/:id/chapters/:n/improve` (autenticado)

O autor diz o que quer naquele capítulo e a IA reescreve a partir disso, mais fiel ao que ele quer e mais real. Corpo:

```json
{
  "instrucao": "Conta a chegada a Luanda em tom de conversa, sem pressa.",
  "rascunho": "1974: cheguei com uma mala de cartão.\n- o primo à espera no aeroporto",
  "material": { "memorias": [ … ] },
  "titulo": "…",
  "resumo": "…"
}
```

- `instrucao`: até **600 caracteres**, opcional. `rascunho`: até **2500 palavras**, opcional — o texto que o autor escreveu. `material` é o mesmo do índice e do capítulo (§14.4), e não é gravado. `titulo`/`resumo` só são usados quando o capítulo é privado.
- Com `rascunho`, a IA reescreve **esse** texto como capítulo do livro, na categoria, no público e no tom do livro, sem inventar factos fora do rascunho e do material escolhido.
- Sem `rascunho`, reescreve o texto já guardado do capítulo seguindo a `instrucao`.
- Sem `instrucao` e sem `rascunho` responde `422 validation_error` com uma mensagem clara. Um capítulo sem texto (e sem rascunho) também é `422`: não há texto por onde reescrever. Num livro privado o servidor não tem o texto do capítulo, por isso a melhoria de um capítulo privado exige sempre um `rascunho`.
- Mesmos limites do §14.5 (2500 palavras, corte com `truncado: true`) e o mesmo limite de 5 escritas por hora (§8). **Nada é gravado**: o `book` e o `chapter` voltam como estavam e o texto melhorado vive no editor do cliente até o autor fazer `PATCH` (§14.7). O que for inventado continua a levar `[ficção]`.

`200`:

```json
{
  "book": { "…": "…" },
  "chapter": {
    "numero": 1,
    "titulo": "A casa do quintal",
    "resumo": "…",
    "texto": "A casa do quintal era o mundo inteiro…",
    "palavras": 1840,
    "estado": "gerado",
    "guardado": false,
    "truncado": false
  },
  "usado": { "rascunho": true, "instrucao": true }
}
```

- Erros: `409 book_no_outline`, `404` (capítulo inexistente), `422` (capítulo fora de 1–25, limites de tamanho, nada a melhorar), `409 book_locked`, `429 rate_limited`, `502`/`504`/`503` como no §14.4.

### 14.7 `PATCH /api/v1/books/:id/chapters/:n` (autenticado)

A edição do autor é a final. Livro público:

```json
{ "titulo": "A casa do avô Chico", "texto": "Texto corrigido…", "estado": "aprovado" }
```

- `titulo`: 1–90. `texto`: não vazio, até 2500 palavras (`422` acima disso — o texto do autor não é cortado às escondidas). `estado`: `revisto` ou `aprovado`, e só depois de o capítulo ter texto.
- Editar o texto marca o capítulo como `revisto`.

Livro privado:

```json
{
  "cifrado": { "v": 1, "alg": "AES-GCM", "iterations": 310000, "salt": "…", "iv": "…", "ct": "…" },
  "palavras": 180,
  "estado": "aprovado"
}
```

- `cifrado` é o envelope do cliente (§5 de `crypto.js`: PBKDF2 + AES-GCM) com `salt`, `iv` e `ct`; até 120 000 caracteres. `texto` ou `titulo` em claro num livro privado dão `422`.
- `200 { "book": { … }, "chapter": { … } }`. `409 book_locked` se o livro estiver aprovado.

### 14.8 `PATCH /api/v1/books/:id` (autenticado) e `DELETE /api/v1/books/:id`

`PATCH` aceita `titulo`, `publico` e `estado` (`em_edicao` ou `aprovado`). Aprovar exige todos os capítulos escritos: com capítulos por escrever responde `422 book_incomplete` com `details.capitulos: [2, 3]`. Aprovado, o livro fecha: qualquer alteração responde `409 book_locked`. `200 { "book": { … } }`.

`DELETE` → `204`; apaga o livro e os capítulos. `404 not_found` se não for do utilizador.

### 14.9 Persistência, limites e cliente

Tabelas `books` (id, user_id, categoria, titulo, publico, paginas, fontes_json, etapas_json, estado, privado, ficcao, criado_em, atualizado_em, aprovado_em) e `book_chapters` (book_id, numero, titulo, resumo, texto, cifrado, palavras, estado, ficcao, criado_em, atualizado_em), criadas no arranque (`applySchema`). Limites: 25 capítulos, 2500 palavras por capítulo, 50 livros por utilizador, 5 gerações por hora por utilizador (§8), 45 s de fornecedor (`BOOK_GEMINI_TIMEOUT_MS`).

No cliente, o ecrã **Biblioteca** mostra as categorias em cartões e os livros do autor; o assistente de criação escolhe público, extensão e que fontes usar (memórias por etapa, pessoas, bens, Vida Digital); a vista de índice lista os capítulos; o editor por capítulo tem **Gerar**, **Regenerar**, **Melhorar** (com o campo opcional «O que queres melhorar?»; o texto do editor vai como rascunho) e **Guardar**, e a versão melhorada fica no editor, com aviso, até o autor guardar ou descartar; a exportação usa `print.css` para imprimir ou guardar em PDF e gera um ficheiro `.html` para guardar. Os livros privados são selados no dispositivo com a palavra-passe do envelope antes de saírem (o servidor só vê `cifrado`).

*Este contrato (versão 1.5) corresponde à implementação em `server/` (testes em `server/test/`). Alterações ao contrato devem atualizar este ficheiro e o servidor em conjunto.*
