# O Livro Vivo v2 — Contrato da API (v1)

> **Versão do contrato:** 2.2 (rev. 2026-12-27: §15.9 pacotes por funcionalidades, licença anual e limites mensais) · **API version:** `v1` · **Data:** 2026-12-27
> **Alterações 1.1 (ajustes de arquitetura):** licença passa a código assinado Ed25519 verificado offline com chave pública no cliente (§5); sync mantém blob opaco versionado com `409` e passa a documentar a fusão registo a registo e tombstones no payload cifrado (§4.6); origem `file://` sai do CORS (o portátil é executável Tauri; o build IIFE de ficheiro único não suporta sync) (§9).
> **Implementação de referência:** `server/` (Node 20 + SQLite, zero ORM).
> **Consumidores:** cliente web/desktop (`app/`), site público (`site/`), Livro Web público (browser), painel de administração (`app/` → `#admin`).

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
| 413 | `payload_too_large` | Corpo acima de `MAX_BODY_BYTES`, ou `ciphertext` acima de 8 MiB, ou comprovativo acima de 5 MB |
| 413 | `quota_exceeded` | Snapshot cifrado acima da quota do pacote da conta (§15.6); `details: { quotaBytes, size }` |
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
  "user": { "id": "usr_01J…", "email": "ana@exemplo.ao", "displayName": "Ana", "role": "user", "createdAt": "…", "mustChangePassword": false },
  "sync": { "version": 3, "updatedAt": "2026-12-22T08:18:12.000Z", "size": 148203 },
  "quota": { "bytes": 5368709120, "used": 148203 },
  "license": { "plan": "lifetime", "status": "active", "expiresAt": null, "activatedAt": "2026-12-22T08:11:00.000Z", "packageGb": 5 }
}
```

`sync` é `null` se nunca houve snapshot; `license` é `null` se o utilizador nunca ativou uma. `quota.bytes` é `null` quando a conta não tem pacote (sem limite) e `used` é o tamanho do snapshot cifrado. `mustChangePassword` é `true` nas contas criadas por aprovação de um pedido (§15.5) ou depois de um restauro de credenciais.

### 3.6 `POST /api/v1/auth/password`

Auth: Bearer. Troca a palavra-passe da própria conta — é o passo que aposenta a temporária entregue na aprovação de um pedido (§15.5).

```json
{ "currentPassword": "…", "newPassword": "…" }
```

`newPassword` 8–256 caracteres e diferente da atual; `currentPassword` errada → `401 invalid_credentials`. Resposta `200 { "ok": true }`; `must_change_password` passa a `false`. As sessões abertas mantêm-se; para cortar sessões antigas usa-se o restauro pelo admin (§15.7).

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
- Quota do pacote (§15.6): se o tamanho do `ciphertext` passar a `quota_bytes` da conta, a resposta é **`413 quota_exceeded`** com `details: { quotaBytes, size }`. Os dados locais e o snapshot já guardado não são tocados.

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
  - Licenças emitidas pelo site (§15.5) acrescentam `sub` (id da conta, `usr_…`) e `pkg` (GB do pacote). São **de um utilizador só**: `maxDevices: 1` e o servidor recusa um código cujo `sub` não coincida com o `user_id` da licença (`404 license_invalid`). Clientes antigos ignoram os campos extra; a verificação offline continua a valer.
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
| `POST /transcribe` | 30 / 60 min / utilizador (cada transcrição é uma chamada ao Gemini com áudio) |
| `POST /conversa` | 40 / 60 min / utilizador (cada mensagem é uma chamada ao Gemini) |
| `POST /follow-ups` | 40 / 60 min / utilizador (cada pedido é uma chamada curta ao Gemini) |
| `POST /import/structure` | 30 / 60 min / utilizador (dividir um texto é uma escrita do Gemini) |
| `POST /import/transcribe` | 20 / 60 min / utilizador (transcrever um ficheiro de áudio ou vídeo) |
| `GET /collab/links/:token` | 60 / 60 min / endereço |
| `POST /collab/links/:token/submissions` | 20 / 60 min / endereço e link |
| `POST /collab/links/:token/transcribe` | 30 / 60 min / endereço e link |
| `POST /collab/links/:token/invites` | 5 / 60 min / endereço e link (até 5 emails por pedido) |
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

Ver `server/.env.example` e `server/README.md` — resumo: `PORT` (8787), `HOST` (0.0.0.0), `DB_PATH` (`./data/livro-vivo.sqlite`), `JWT_SECRET` (obrigatório, ≥ 32 chars), `ADMIN_EMAIL`/`ADMIN_PASSWORD` (bootstrap), `CORS_ORIGINS`, `MAX_BODY_BYTES`, `TRUST_PROXY`, `RATE_LIMIT_DISABLED` (só testes), `LICENSE_PRIVATE_KEY` ou `LICENSE_PRIVATE_KEY_PATH` (chave Ed25519; gerada automaticamente em `data/keys/` se ausente em desenvolvimento), `LICENSE_KEY_ID`. Vida Digital (§12–§13): `TAVILY_API_KEY`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `VIDA_TAVILY_TIMEOUT_MS`, `VIDA_GEMINI_TIMEOUT_MS`, `VIDA_MAX_FINDINGS`, `VIDA_EXTRACT_TIMEOUT_MS`, `VIDA_MAX_SOURCE_CHARS`, `VIDA_MAX_DOCUMENT_BYTES`, `VIDA_GEMINI_SOURCE_CHARS`. Livros (§14): `BOOK_GEMINI_TIMEOUT_MS` (45 000), `BOOK_MAX_MATERIAL_CHARS` (40 000), `BOOK_MAX_CHAPTER_WORDS` (2500). Camada comercial (§15): `PAYMENT_IBAN`/`PAYMENT_ENTITY`/`PAYMENT_HOLDER`/`PAYMENT_NOTE`, `REFERENCE_PREFIX`, `EVIDENCIAS_DIR`, `COMPROVATIVO_MAX_BYTES`, `SMTP_HOST`/`SMTP_PORT`/`SMTP_SECURE`/`SMTP_USER`/`SMTP_PASS`/`SMTP_FROM`/`SMTP_FROM_NAME`, `APP_PUBLIC_URL`. Voz para texto (§16): `TRANSCRIBE_GEMINI_TIMEOUT_MS`, `TRANSCRIBE_MAX_BYTES`, `TRANSCRIBE_MAX_CHARS` (usa as chaves do §12). Conversa segura (§17): `CONVERSA_GEMINI_TIMEOUT_MS` (usa as mesmas chaves). Colaboração à distância (§18): `COLLAB_LINK_DAYS`, `COLLAB_MAX_FILE_BYTES`. Ethical Will por email (§19): `SEALS_CHECK_MINUTES` (10). Ilustração (§20): `GEMINI_IMAGE_MODEL`, `ILLUSTRATE_GEMINI_TIMEOUT_MS` (60000). Perguntas de seguimento (§21): `SEGUIMENTO_GEMINI_TIMEOUT_MS` (30000; usa as chaves do §12). Pergunta da semana (§23): `DIGEST_CHECK_MINUTES` (30; usa o SMTP do §15 e `APP_PUBLIC_URL` no link do email). Importação (§24): `IMPORT_GEMINI_TIMEOUT_MS` (60000), `IMPORT_MAX_FILE_BYTES` (12 MiB). Livro já escrito (§25): `BOOK_IMPORT_MAX_CHARS` (400000). Ficheiros (§28): `BLOBS_DIR` (por omissão `data/blobs` ao lado da base), `BLOB_MAX_BYTES` (64 MiB).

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

---

## 15. Camada comercial — site público, pedido de licença e administração

Fecha o ciclo de venda: o site mostra a oferta e os pacotes, o cliente pede a licença e recebe uma **referência de pagamento**, envia o comprovativo, e o administrador aprova — o servidor cria a conta, emite um **código Ed25519 de um só utilizador** e entrega as credenciais.

Princípios, válidos em todas as rotas desta secção:

- **O admin nunca vê dados do cliente.** Só metadados: pedido, email, telefone, localidade, pacote, consumo em bytes e estado. O conteúdo do livro continua cifrado no cliente (§4).
- **Um código = um utilizador.** As licenças emitidas aqui têm `maxDevices: 1`, ficam ligadas a `users.id` e o payload leva `sub` e `pkg` (§5.0); não se transferem.
- **Nada de dados pessoais em logs.** Os comprovativos vivem em `server/data/comprovativos` (fora do git), com nome opaco; o email só existe na BD.

### 15.1 `GET /api/v1/public/packages` (público)

Devolve os pacotes ativos, por ordem. Sem `code` de erro próprio.

```json
{ "packages": [ { "id": "pkg_5gb", "nome": "Família", "gb": 5, "precoCentavos": 2500, "moeda": "EUR",
                  "preco": 25, "ativo": true, "ordem": 2, "quotaBytes": 5368709120 } ] }
```

`precoCentavos: 0` significa «a combinar»; o site mostra «Preço a combinar».

### 15.2 `POST /api/v1/license-requests` (público)

```json
{ "nome": "Ana Silva", "email": "ana@exemplo.ao", "telefone": "+244923000111",
  "pais": "Angola", "cidade": "Luanda", "packageId": "pkg_5gb", "livroNome": "A minha vida" }
```

- `nome` 2–120, `email` válido, `telefone` 6–32, `pais`/`cidade` 2–80, `livroNome` 1–120, `packageId` de um pacote **ativo**.
- Validação falhada → `422 validation_error` com `details.fields`.
- Limite: 5 pedidos por hora por IP (`429 rate_limited`).

Resposta `201`:

```json
{ "pedido": { "id": "req_01J…", "referencia": "LV-2026-00042", "estado": "pedido",
              "pacote": { "nome": "Família", "gb": 5 }, "livro": "A minha vida",
              "criadoEm": "…", "comprovativoRecebido": false },
  "pagamento": { "iban": "AO06 …", "entidade": "…", "titular": "…", "nota": "…" },
  "token": "<48 hex>" }
```

- **Referência de pagamento:** `PREFIXO-ANO-SEQUÊNCIA` (ex.: `LV-2026-00042`). O prefixo configura-se no painel (§15.8); a sequência é anual, começa em `00001` e vive em `reference_counters`. A referência é única na tabela.
- **`token` só é devolvido nesta resposta.** É a chave do pedido: autoriza a leitura do estado, o recibo e o envio do comprovativo. Guardado só como SHA-256. Um pedido perdido resolve-se com o admin.

### 15.3 `GET /api/v1/license-requests/:id` e `…/recibo` (público, com token)

`?token=<token>` (ou cabeçalho `X-Request-Token`). Sem token válido → `404 not_found` (não revela existência).

- `GET …/:id` → `200 { pedido: { referencia, estado, pacote, livro, criadoEm, comprovativoRecebido }, pagamento }`.
- `GET …/:id/recibo?token=…` → `200 text/html`, página imprimível do pedido com a referência, os dados de pagamento, o pacote e o estado. É o «comprovativo do pedido» que o cliente descarrega ou imprime em PDF. `Cache-Control: no-store`, `noindex`.

### 15.4 `POST /api/v1/license-requests/:id/comprovativo` (público, com token)

```json
{ "token": "<token do pedido>", "mimeType": "application/pdf", "data": "<ficheiro em Base64 padrão>" }
```

- Tipos aceites: `application/pdf`, `image/png`, `image/jpeg`, `image/webp`. O tipo é confirmado **pelos primeiros bytes** (magic number), não pelo que o cliente declara → `415 unsupported_media_type`.
- Máximo **5 MB** (`COMPROVATIVO_MAX_BYTES`) → `413 payload_too_large`.
- Ficheiro guardado em `server/data/comprovativos/<pedido>-<aleatório>.bin`, modo 600, fora do git; a BD guarda o nome, o tipo e o tamanho.
- O estado passa a `comprovativo_recebido` (só a partir de `pedido`); um pedido `recusado` recusa o envio (`422`). Substituir o comprovativo apaga o anterior.
- Resposta `200 { pedido: { … }, comprovativo: { bytes, mimeType, recebidoEm } }`. Limite: 10 envios por hora por IP.

### 15.5 Aprovação, entrega e recusa (admin)

Rotas com `auth: admin` (§6); não-admin → `403 forbidden`, sem Bearer → `401 unauthorized`. Todas registam auditoria (§15.8).

| Rota | Efeito |
|---|---|
| `GET /api/v1/admin/license-requests?estado=&q=&limit=50&offset=0` | lista com `entrega` e `total` |
| `GET /api/v1/admin/license-requests/:id` | pedido completo, incluindo a mensagem de entrega guardada |
| `GET /api/v1/admin/license-requests/:id/comprovativo` | ficheiro binário (`Content-Disposition: attachment`, `no-store`) |
| `POST …/:id/pay` | `pedido`/`comprovativo_recebido` → `pago` |
| `POST …/:id/approve` | cria conta, emite licença, tenta entregar (ver abaixo) |
| `POST …/:id/reject` `{ "nota": "3–500 caracteres" }` | → `recusado`; um pedido aprovado/entregue não se recusa |
| `POST …/:id/resend` | repete a entrega da mensagem guardada; sem SMTP → `422` com `details.fields.smtp` |

**Estados:** `pedido` → `comprovativo_recebido` → `pago` → `aprovado` → `entregue`, com `recusado` como saída (exceto depois da aprovação).

**Aprovar** (`POST …/approve`) faz, numa transação:

1. Recusa (`422`) se o email já tem conta — nesse caso usa-se o restauro de credenciais (§15.7).
2. Cria `users` com `role: "user"`, `quota_bytes = gb × 1 GiB`, `must_change_password = 1` e uma palavra-passe temporária (hash argon2id).
3. Cria `licenses` com `plan: "lifetime"`, `max_devices: 1`, `user_id`, `package_gb` e emite o código Ed25519 com `sub` e `pkg`.
4. Envia o email de credenciais (assunto, email, palavra-passe temporária, endereço da app e o código) por SMTP.
   - Enviado → estado `entregue`, `entrega.estado: "enviado"`.
   - **Sem SMTP configurado** → estado `aprovado`, `entrega.estado: "por_enviar"` e `entrega.mensagem` com a mensagem pronta para o admin copiar; o código vai também na resposta (`licenca.codigo`).

Resposta `200`:

```json
{ "pedido": { … "estado": "entregue" }, "conta": { "id": "usr_…", "quotaBytes": 5368709120 },
  "licenca": { "id": "lic_…", "plan": "lifetime", "gb": 5, "codigo": null },
  "entrega": { "email": "enviado", "mensagem": null } }
```

### 15.6 Quotas

`users.quota_bytes` limita o snapshot cifrado de cada conta. No `PUT /sync/snapshot`, `ciphertext` acima da quota → **`413 quota_exceeded`** com `details: { quotaBytes, size }`; o snapshot guardado mantém-se intacto e a app explica o limite. `quota_bytes` NULL = sem limite (contas antigas). O consumo que o admin vê é `snapshots.size`, nunca o conteúdo.

### 15.7 Contas e restauro de credenciais (admin)

| Rota | Efeito |
|---|---|
| `GET /api/v1/admin/accounts?q=&limit=50&offset=0` | `{ accounts: [ { id, email, nome, criadoEm, quotaBytes, consumoBytes, sincronizadoEm, pacoteGb, plano, licenseId } ], total, limit, offset }` |
| `PATCH /api/v1/admin/accounts/:id` `{ "quotaBytes": 10737418240 }`, `{ "gb": 10 }` ou `{ "quotaBytes": null }` | altera a quota |
| `POST /api/v1/admin/accounts/:id/reset-password` | nova palavra-passe temporária, `must_change_password = 1`, **revoga os refresh tokens** da conta e envia por email (ou devolve `entrega.mensagem`) |

O restauro repõe o acesso à conta. **Não lê nem altera dados**: o snapshot cifrado exige a palavra-passe de sincronização, que o servidor nunca teve.

### 15.8 Pacotes, definições e auditoria (admin)

- `GET|POST /api/v1/admin/packages`, `PATCH|DELETE /api/v1/admin/packages/:id`. Corpo: `{ nome, gb, precoCentavos, moeda, ativo, ordem }` (`gb` 1–1000, `precoCentavos` inteiro ≥ 0).
- `GET|PATCH /api/v1/admin/settings`. Corpo parcial: `{ pagamento: { iban, entidade, titular, nota }, referencia: { prefixo } }`. O prefixo é normalizado para letras e números (máx. 8); os valores vivem na tabela `settings` e só são semeados pelas variáveis de ambiente na primeira vez.
- `GET /api/v1/admin/audit?limit=100&offset=0` → `{ entries: [ { id, adminUserId, acao, alvoTipo, alvoId, detalhe, criadoEm } ], total }`.

Ações auditadas: `pedido.pago`, `pedido.aprovado`, `pedido.recusado`, `pedido.entregue`, `pedido.comprovativo_aberto`, `pacote.criado`, `pacote.atualizado`, `pacote.removido`, `conta.quota_alterada`, `conta.palavra_passe_reposta`, `definicoes.atualizadas`. O `detalhe` leva ids e contagens, nunca email nem conteúdo.

### 15.9 Persistência, ficheiros e configuração

Tabelas criadas no arranque (`applySchema`): `packages`, `license_requests`, `reference_counters`, `settings`, `admin_audit`; colunas novas em `users` (`quota_bytes`, `license_id`, `must_change_password`) e em `licenses` (`user_id`, `package_gb`).

| Variável | Para que serve |
|---|---|
| `PAYMENT_IBAN`, `PAYMENT_ENTITY`, `PAYMENT_HOLDER`, `PAYMENT_NOTE` | dados de pagamento iniciais (depois vivem no painel) |
| `REFERENCE_PREFIX` | prefixo inicial da referência (default `LV`) |
| `EVIDENCIAS_DIR` | pasta dos comprovativos (default `server/data/comprovativos`) |
| `COMPROVATIVO_MAX_BYTES` | máximo do comprovativo (default 5 MiB) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `SMTP_FROM_NAME`, `SMTP_TIMEOUT_MS` | envio das credenciais; sem `SMTP_HOST`/`SMTP_FROM` a entrega fica «por enviar» |
| `APP_PUBLIC_URL` | endereço da app citado nos emails (default `https://livro-vivo-app.onrender.com`) |

O site público (`site/`) é estático: lê os pacotes de §15.1 e usa §15.2–§15.4. A origem do site tem de constar de `CORS_ORIGINS` (§9).

### 15.9 Pacotes por funcionalidades, licença anual e limites (2.2)

O espaço deixou de ser o argumento: os três pacotes distinguem-se pelo que deixam fazer.

| Pacote | Preço anual | Preço mensal (+10%) |
|---|---|---|
| Essencial | 300.000 Kz | 27.500 Kz |
| Família | 750.000 Kz | 68.750 Kz |
| Arquivo | 1.200.000 Kz | 110.000 Kz |

O mensal é sempre `anual / 12 × 1,1`. A licença é **anual** (ou mensal): `plan: "annual"` com
`expiresAt` a um ano (ou 30 dias) da aprovação. Já não se emitem licenças vitalícias.

`GET /api/v1/public/packages` passa a devolver, por pacote:

```json
{ "id": "pkg_familia", "nome": "Família", "descricao": "…", "gb": 5,
  "precoCentavos": 75000000, "precoAnualCentavos": 75000000, "precoMensalCentavos": 6875000,
  "moeda": "AOA", "preco": 750000, "precoMensal": 68750, "quotaBytes": 5368709120,
  "inclui": { "vidaDigital": true, "livrosIa": true, "ilustracao": true,
              "colaboracaoRemota": true, "ethicalWillEmail": true, "voz": true, "conversa": true },
  "limites": { "dispositivos": 3, "armazenamentoGb": 5, "pesquisasVida": 10, "livrosIa": 1,
               "ilustracoes": 10, "vozMinutos": 60, "conversaMensagens": 200,
               "linksColaboracao": 10, "cartasEmail": 5 } }
```

`precoCentavos` continua a ser o valor anual, para quem já lia o campo.

**Pedido de licença:** `POST /api/v1/license-requests` aceita `ciclo: "anual" | "mensal"`
(omissão `anual`); o valor a pagar fica guardado no pedido (`valor_centavos`) e é o do ciclo
escolhido. A resposta do pedido (`GET /license-requests/:id`) inclui
`pacote: { nome, gb, ciclo, valorCentavos }`.

**Limites.** Contados por utilizador, funcionalidade e mês (`usage_counters`), sempre antes do
gasto e registados só quando a coisa aconteceu:

| Funcionalidade | Rota | Conta |
|---|---|---|
| `pesquisasVida` | `POST /vida/search` | uma pesquisa |
| `livrosIa` | `POST /books` | um livro |
| `ilustracoes` | `POST /illustrate` | uma imagem |
| `vozMinutos` | `POST /transcribe` | minutos (`duracaoSegundos` do cliente, ou ≈2 KB/s) |
| `conversaMensagens` | `POST /conversa` | uma mensagem |
| `cartasEmail` | `POST /seals` | uma carta entregue por email |
| `linksColaboracao` | `POST /collab/links` | links ativos (não é mensal) |

Sem licença ou com papel `admin`, nada é limitado. Esgotado o limite, a resposta é
**`402 plan_limit`** com `details: { funcionalidade, limite, plano }`; uma funcionalidade fora do
pacote devolve o mesmo `402` com `limite: 0`.

O site mostra os três pacotes com o que cada um inclui e o ciclo de pagamento; o painel de
administração edita preço anual, preço mensal, GB, limites e o que o pacote inclui.

---

## 16. Voz para texto — `POST /api/v1/transcribe`

Transcreve uma gravação ou um ficheiro de áudio para texto, para o autor o rever antes de guardar. **O áudio não é guardado**: passa pelo Gemini e o que volta é só o texto. A transcrição é uma alternativa à escrita na aba «Perguntas» — não substitui nem altera a secção Áudio, que guarda gravações e continua sem transcrição automática.

### 16.1 Pedido

`POST /api/v1/transcribe`, Bearer de utilizador:

```json
{ "audio": "<base64>", "mimeType": "audio/webm" }
```

- `audio` — o áudio em base64. O prefixo `data:…;base64,` que o browser põe nos ficheiros é aceite e retirado; espaços e quebras de linha também.
- `mimeType` — um de `audio/webm`, `audio/ogg`, `audio/mp4`, `audio/m4a`, `audio/x-m4a`, `audio/mpeg`, `audio/mp3`, `audio/wav`, `audio/x-wav`, `audio/aac`, `audio/aiff`, `audio/flac`. Parâmetros como `;codecs=opus` são ignorados. O cliente envia o que o `MediaRecorder` gravou; num ficheiro escolhido à mão usa o tipo declarado ou, quando não vem, a extensão (`.m4a` → `audio/mp4`, `.wav` → `audio/wav`, …).
- O corpo pode ir até ~16 MiB: o limite é o do áudio (12 MiB) já em base64, mais margem.

### 16.2 Resposta `200`

```json
{ "texto": "A minha mãe proibiu-nos de chegar ao poço.", "caracteres": 40, "cortado": false }
```

- `texto` — o que foi dito, palavra por palavra, com parágrafos quando muda de assunto. Só pontuação, maiúsculas e repetições óbvias são corrigidas: sinónimos, resumos e “melhorias” de estilo não entram.
- `caracteres` — comprimento do texto devolvido.
- `cortado` — `true` quando o texto passou de 20 000 caracteres (`TRANSCRIBE_MAX_CHARS`) e foi cortado; a app avisa para o autor rever.

### 16.3 Erros

| Código | HTTP | Quando |
|---|---|---|
| `validation_error` | 422 | `mimeType` fora da lista, `audio` vazio ou fora de base64 (`details.fields` diz qual) |
| `payload_too_large` | 413 | áudio acima de 12 MiB (`TRANSCRIBE_MAX_BYTES`) |
| `voice_empty` | 422 | a gravação não tem fala que se perceba — a rota nunca inventa texto |
| `transcribe_unavailable` | 503 | falta `GEMINI_API_KEY` (`details.missing`) |
| `provider_error` / `provider_timeout` | 502 / 504 | o Gemini falhou ou demorou (`TRANSCRIBE_GEMINI_TIMEOUT_MS`); a app pede para tentar outra vez |
| `rate_limited` | 429 | mais de 30 transcrições numa hora pelo mesmo utilizador |

Nada é gravado em caso de erro, e nenhuma rota de leitura devolve áudio.

### 16.4 Cliente

No formulário da memória (`#pergunta`, criar e editar), por baixo do campo **«O que aconteceu»**, a linha de voz tem:

- **Gravar voz / Parar** — microfone com `MediaRecorder` (WebM/Opus, MP4 ou OGG conforme o browser), relógio visível e paragem automática aos 10 minutos.
- **Carregar áudio** — escolhe um ficheiro do dispositivo (MP3, M4A, OGG, WAV, WebM, AAC, FLAC, AIFF).
- Enquanto transcreve, a nota do campo diz o que está a acontecer; o texto entra no campo **acrescentado ao que lá está**, separado por um parágrafo novo, e o autor corrige-o antes de guardar.

Sem conta ligada ao servidor (`Os meus dados → Sincronização`), sem ligação ou sem a chave configurada, a app explica o que falta e a escrita à mão continua a funcionar. A gravação descartada no fim: não entra na cópia de segurança nem na sincronização.

### 16.5 Configuração

| Variável | Default | Para que serve |
|---|---|---|
| `TRANSCRIBE_GEMINI_TIMEOUT_MS` | 45 000 | espera máxima pelo Gemini |
| `TRANSCRIBE_MAX_BYTES` | 12 582 912 (12 MiB) | tamanho máximo do áudio |
| `TRANSCRIBE_MAX_CHARS` | 20 000 | tamanho máximo do texto devolvido |

Usa `GEMINI_API_KEY` e `GEMINI_MODEL` (§12). Sem chave a rota responde `503 transcribe_unavailable` com `details.missing`, como as restantes rotas do Gemini.

---

## 17. Conversa segura — `POST /api/v1/conversa`

Um acompanhante com quem se fala do que custa. **Não é terapia, não diagnostica e não substitui um psicólogo**: as instruções do modelo proíbem rótulos clínicos, diagnósticos, medicação e promessas de cura (§17.4). A conversa fica cifrada no dispositivo (§17.3) e o servidor **não guarda as mensagens nem as respostas**.

### 17.1 Pedido

`POST /api/v1/conversa`, Bearer de utilizador:

```json
{
  "mensagens": [
    { "papel": "utilizador", "texto": "Perdi o meu pai em outubro." },
    { "papel": "acompanhante", "texto": "Lamento muito. Como têm sido os dias?" },
    { "papel": "utilizador", "texto": "Difíceis à noite." }
  ]
}
```

- `papel` — `utilizador` ou `acompanhante`. A última mensagem tem de ser do utilizador.
- `texto` — 1 a 4 000 caracteres por mensagem; a conversa toda até 48 000 caracteres; até 60 mensagens. Acima disso o cliente começa uma conversa nova (a antiga fica guardada).

### 17.2 Resposta `200`

```json
{ "resposta": "Difíceis à noite costumam ser as piores. O que é que te aparece mais nessa hora?" }
```

A resposta não é guardada: o cliente acrescenta-a ao histórico e volta a selar o envelope no dispositivo. Nenhuma rota devolve conversas antigas.

### 17.3 Modelo de privacidade

- **No dispositivo**: cada conversa é um registo `conversas` com `id`, `createdAt`, `lastAt`, `count` e um **envelope** `{ v, alg, iterations, salt, iv, ct }` (PBKDF2-SHA-256 + AES-256-GCM, o mesmo do Ethical Will, §2 do app). O texto em claro nunca é gravado; a palavra-passe só existe em memória, enquanto a aplicação estiver aberta, e **não há recuperação**.
- **Na rede**: as mensagens seguem para o servidor a cada resposta, porque o acompanhante é o Gemini (§12). O servidor não as grava nem as inclui em registos; a única tabela tocada é a de contas, para autenticar o pedido.
- **No servidor**: nada. Nem histórico, nem resumo, nem título da conversa.
- A conversa selada entra na cópia de segurança e na sincronização como qualquer registo: quem tiver a cópia sem a palavra-passe continua sem a ler.

### 17.4 Instruções do acompanhante

O `systemInstruction` enviado ao Gemini (texto completo em `server/src/conversa/index.js`) impõe: escutar primeiro e responder com as palavras da pessoa; **nunca diagnosticar** nem usar rótulos, escalas ou percentagens; dizer com clareza, se lhe pedirem um diagnóstico, que só um psicólogo ou médico que veja a pessoa o pode dar; não receitar nada; não inventar factos sobre a vida dela; propor no máximo uma pergunta ou um exercício curto; e, perante sinais de risco (vontade de se matar, de se ferir, de magoar alguém, abuso, violência), dizer que isso é sério, que não deve ficar sozinha e que procure ajuda imediata. **Nunca inventa nem cita linhas de apoio**: quando indica contactos usa só os de Angola — emergência nacional 111, ambulância 112, bombeiros 115 — e a app mostra-os no bloco de apoio (§17.5). Responde em português de Portugal, em 2 a 5 parágrafos curtos.

### 17.5 Apoio imediato no cliente

A app não depende do modelo para reconhecer risco: `src/core/conversa.js` tem uma lista de frases (português, com e sem acentos) e, quando alguma aparece numa mensagem do utilizador, mostra um bloco de apoio com **emergência nacional 111**, ambulância 112, bombeiros 115 e o Hospital Psiquiátrico de Luanda (+244 222 335 870), mais a indicação de falar com uma pessoa de confiança e de procurar uma urgência. Um falso positivo só acrescenta este bloco: nunca bloqueia a conversa nem esconde as mensagens.

### 17.6 Erros

| Código | HTTP | Quando |
|---|---|---|
| `validation_error` | 422 | `mensagens` vazio, papel desconhecido, texto vazio ou acima de 4 000 caracteres, conversa acima de 60 mensagens ou 48 000 caracteres, última mensagem do acompanhante |
| `conversa_unavailable` | 503 | falta `GEMINI_API_KEY` (`details.missing`) |
| `provider_error` / `provider_timeout` | 502 / 504 | o Gemini falhou ou demorou (`CONVERSA_GEMINI_TIMEOUT_MS`); a app guarda a mensagem e oferece «Tentar outra vez» |
| `rate_limited` | 429 | mais de 40 mensagens numa hora pelo mesmo utilizador |

### 17.7 Cliente

Rota **Conversa** (`#conversa`, grupo «O livro», a seguir ao Mapa emocional):

- Primeiro acesso — escolher a palavra-passe da conversa (mínimo 8 caracteres, duas vezes) e um aviso à vista: não é terapia, e se estiver em perigo ligue o 111 (ou o número de emergência do país).
- Conversas seguintes — abrir com a palavra-passe. A lista mostra data, número de mensagens e a última vez, nunca o conteúdo; permite apagar uma conversa.
- Na conversa — as falas em bolhas (tu à direita, o acompanhante à esquerda), hora de cada uma, «O acompanhante está a escrever…», e «Trancar» para esquecer a palavra-passe. A mensagem é selada **antes** do pedido: se a resposta falhar, o que foi escrito não se perde e há «Tentar outra vez».
- Sem conta ligada ao servidor (perfil novo, outro browser ou sessão terminada) a página **avisa antes de se escrever**, com um atalho «Ligar a conta» para Os meus dados → Sincronização; o que estiver escrito no campo é guardado como rascunho da página e não se perde ao ir ligar. A página volta a si sozinha quando a sincronização muda de estado, e «Tentar outra vez» envia o que ficou por responder. Nunca se inventa resposta.

### 17.8 Configuração

| Variável | Default | Para que serve |
|---|---|---|
| `CONVERSA_GEMINI_TIMEOUT_MS` | 45 000 | espera máxima pelo Gemini |

Usa `GEMINI_API_KEY` e `GEMINI_MODEL` (§12). Sem chave a rota responde `503 conversa_unavailable`.

---

## 18. Colaboração à distância — links públicos

Quem tem a memória não tem a aplicação. O autor cria um link, manda-o por mensagem ou email, e a pessoa escreve ou dita num editor no browser, sem conta e sem instalar nada. A memória só entra no livro quando o autor aprova; a aprovação manda um email de agradecimento a quem enviou. O mesmo link serve para a pessoa convidar outra.

### 18.1 O autor cria o link

`POST /api/v1/collab/links` (Bearer de utilizador):

```json
{ "ownerName": "Miguel Diogo Evaristo", "stage": "infantil", "question": "Qual é a primeira coisa de que te lembras?" }
```

Resposta `201`:

```json
{ "link": { "id": "cl_…", "token": "<48 hex>", "url": "https://livro-vivo-app.onrender.com/colab.html?t=…", "question": "…", "stage": "infantil", "createdAt": "…", "expiresAt": "…", "revoked": false } }
```

`ownerName` é o nome que quem colabora vê (vem do perfil). `stage` e `question` são opcionais. O link vale `COLLAB_LINK_DAYS` dias (60 por omissão).

- `GET /api/v1/collab/links` (autenticado) — os links do autor, com `pending`.
- `DELETE /api/v1/collab/links/:id` (autenticado) — fecha o link; quem o tiver deixa de enviar.

### 18.2 A página pública

`GET /api/v1/collab/links/:token` — sem sessão. Devolve `{ ownerName, question, stage, expiresAt }`, ou `404` se o link não existe ou foi fechado, ou `410 gone` se expirou.

O editor é `app/colab.html` (com `colab.js` e `assets/css/colab.css`), servido no alojamento estático. Lê o token de `?t=`, usa a API pública e aceita `?api=` para apontar a outro servidor.

### 18.3 Enviar a memória

`POST /api/v1/collab/links/:token/submissions` — sem sessão:

```json
{ "authorName": "Tia Amélia", "authorEmail": "amelia@exemplo.ao", "title": "A tarde do poço",
  "narrative": "Estávamos os três no quintal…", "transcribed": true,
  "image": "<base64>", "imageType": "image/jpeg", "imageName": "quintal.jpg" }
```

- `narrative` até 20 000 caracteres; `title` até 160; `authorName` até 120; `authorEmail` válido (é o endereço do agradecimento).
- `image` é opcional: JPG, PNG ou WebP até `COLLAB_MAX_FILE_BYTES` (5 MB). Fica em `dataDir/collab/<id>.<ext>`.
- Resposta `201 { received: true, id }`.

`POST /api/v1/collab/links/:token/transcribe` — sem sessão, o mesmo corpo do §16 (`{ audio, mimeType }`). O áudio **não é guardado**: só o texto volta, e é esse texto que segue na submissão.

### 18.4 O autor revê

- `GET /api/v1/collab/submissions?status=pending|approved|rejected|all` (autenticado) — até 100 por pedido, com `authorName`, `title`, `narrative`, `transcribed`, `hasImage`, `stage`, `createdAt`, `thanked`.
- `GET /api/v1/collab/submissions/:id/media` (autenticado) — a imagem em base64, **só enquanto a memória está à espera**.
- `POST /api/v1/collab/submissions/:id/review` (autenticado) — `{ "decision": "approve" | "reject" }`.

Na aprovação o servidor manda o agradecimento a `authorEmail` e responde `{ status: "approved", thanked: true|false, email }`; `thanked: false` quando o SMTP não está configurado (o texto fica pronto a reenviar). Em qualquer das decisões a imagem é apagada do servidor. Rever duas vezes devolve `409 conflict`.

### 18.5 Convites

`POST /api/v1/collab/links/:token/invites` — sem sessão:

```json
{ "inviterName": "Tia Amélia", "emails": ["primo@exemplo.ao"], "message": "Lembras-te do verão no Lubango?" }
```

Até 5 emails por pedido; o servidor envia o convite com o mesmo link e uma mensagem calorosa. Resposta `{ sent, pending }`: `pending` são os que ficaram por enviar (sem SMTP). Cada convite fica registado em `collab_invites` (email, data, se saiu).

### 18.6 Privacidade

- O texto e a imagem de uma memória **à espera de decisão ficam no servidor em claro** (a base do servidor não tem a frase-passe do autor). Entram cifrados no livro local só depois de aprovados, e a imagem é apagada do servidor na decisão.
- O áudio nunca é guardado: é transcrito e devolvido como texto (§16).
- Os links não dão acesso ao livro: só permitem enviar e convidar. Fechar um link corta os dois.

### 18.7 Erros

| Código | HTTP | Quando |
|---|---|---|
| `validation_error` | 422 | faltam nome, email válido, título ou texto; imagem fora de JPG/PNG/WebP; convite sem emails |
| `payload_too_large` | 413 | imagem acima de 5 MB ou áudio acima do limite do §16 |
| `not_found` | 404 | link inexistente, fechado, ou memória que não é do autor |
| `gone` | 410 | link expirado |
| `conflict` | 409 | memória já revista |
| `rate_limited` | 429 | limites do §8 |
| `transcribe_unavailable` | 503 | falta a chave do Gemini na transcrição pública |

### 18.8 Cliente

Na página **Colaboração** da app: criar o link (etapa e pergunta opcionais), copiar, ver os links com quantas memórias esperam e fechá-los; e, em «Chegaram por link», ler cada memória, aprovar (entra no livro com a fotografia e o nome de quem a enviou) ou recusar. Sem conta ligada ao servidor, a página diz o que falta para poder convidar à distância.

---

## 19. Ethical Will entregue a quem não tem o sistema

O autor sela a carta no dispositivo (o texto é cifrado com a palavra-passe, §2 do app) e escolhe **quem** a recebe, por **email**, e **quando** se abre. O servidor guarda o envelope cifrado e manda dois emails: no momento de selar, a explicação, a palavra-passe a guardar e a data; na data, o link de abertura. O destinatário não tem conta nem instala nada — abre o link no browser, escreve a palavra-passe e a carta é decifrada **no browser dele**.

### 19.1 O autor entrega a carta

`POST /api/v1/seals` (Bearer de utilizador):

```json
{ "kind": "ethical-will", "recipient": "Ana", "recipientEmail": "ana@exemplo.ao",
  "openDate": "2027-04-03", "sealedAt": "2026-12-27T09:00:00.000Z", "sealedBy": "Miguel Diogo Evaristo",
  "envelope": { "v": 1, "alg": "PBKDF2-SHA256/AES-256-GCM", "iterations": 600000,
                "salt": "<base64>", "iv": "<base64>", "ct": "<base64>" },
  "password": "frase de quatro palavras" }
```

- `kind`: `ethical-will`, `time-capsule` ou `memories`. `recipient` até 120 caracteres; `recipientEmail` válido; `openDate` em `YYYY-MM-DD`, hoje ou depois.
- `envelope` é o mesmo formato do §2 do app: PBKDF2-SHA-256 (600 000 iterações) + AES-256-GCM, com o sal do domínio `livro-vivo/envelope/v1|` e o texto de integridade `["livro-vivo/seal/1", kind, recipient, openDate, sealedAt, sealedBy]`.
- `password` (≥ 8 caracteres) **não é guardada**: serve só para o primeiro email. **O servidor nunca guarda o texto em claro.**
- Resposta `201`:

```json
{ "seal": { "id": "sl_…", "recipient": "Ana", "recipientEmail": "ana@exemplo.ao", "openDate": "2027-04-03",
            "welcome": "enviado", "open": "por_enviar", "openedAt": null, "revoked": false },
  "link": "https://livro-vivo-app.onrender.com/envelope.html?t=…", "entrega": "enviado" }
```

`entrega` (e `seal.welcome`) é `por_enviar` quando o SMTP não está configurado ou o envio falhou: a carta fica guardada e o email pode ser reenviado.

- `GET /api/v1/seals` — as cartas do autor, sem envelopes.
- `POST /api/v1/seals/:id/welcome` — `{ "password": "…" }`: reenvia o primeiro email. O servidor **prova** a palavra-passe abrindo o envelope em memória (não a guarda, não guarda o texto); se não abrir, `422 validation_error`. Se a data já tiver chegado e o link ainda não seguiu, manda também o segundo email (`link: "enviado"`).
- `DELETE /api/v1/seals/:id` — retira a carta: o link passa a responder `410` e o envelope é apagado (`204`).

### 19.2 A entrega na data

Ao arrancar e a cada `SEALS_CHECK_MINUTES` (10 por omissão), o servidor procura as cartas com `open_date <= hoje` e `open_estado = 'por_enviar'`, e manda o segundo email com o link. O envio é idempotente (`open_estado` passa a `enviado`). No plano gratuito o servidor adormece: a carta sai no arranque seguinte, no próprio dia.

`POST /api/v1/admin/seals/deliver` (Bearer de administrador) corre a entrega a pedido e devolve `{ enviadas, porEnviar }`.

### 19.3 A página pública

`GET /api/v1/public/seals/:token` — sem sessão, em qualquer momento:

```json
{ "recipient": "Ana", "kind": "ethical-will", "sealedBy": "Miguel Diogo Evaristo",
  "sealedAt": "…", "openDate": "2027-04-03", "ready": true, "opened": false,
  "aad": "[\"livro-vivo/seal/1\",…]", "envelope": { "v": 1, … } }
```

Antes da data devolve `ready: false` e **não devolve `envelope` nem `aad`**: a data é uma fechadura do servidor, não uma frase no email. Depois da data devolve o envelope e o texto de integridade, e a cifra é aberta no browser de quem recebe — a palavra-passe nunca é enviada ao servidor.

`POST /api/v1/public/seals/:token/opened` — sem sessão, `204`: regista a primeira abertura (o autor vê `openedAt`).

A página é `app/envelope.html` (com `envelope.js` e `assets/css/carta.css`), servida no alojamento estático; lê o token de `?t=` e aceita `?api=`.

### 19.4 Privacidade

- O servidor guarda o **envelope cifrado** e os metadados (nome e email de quem recebe, data). Não guarda o texto, nem a palavra-passe, nem chaves derivadas.
- O reenvio do primeiro email prova a palavra-passe decifrando o envelope em memória — é o único momento em que existe texto em claro, e só na memória do processo.
- Retirar a carta apaga o envelope e corta o link.

### 19.5 Erros

| Código | HTTP | Quando |
|---|---|---|
| `validation_error` | 422 | email inválido, data em falta ou passada, envelope incompleto, palavra-passe curta |
| `validation_error` | 422 | palavra-passe que não abre o envelope (reenvio) |
| `not_found` | 404 | carta ou token inexistente |
| `gone` | 410 | carta retirada pelo autor |
| `rate_limited` | 429 | limites do §8 (`sealCreate`, `sealResend`, `sealPublic`) |

### 19.6 Cliente

Na página **Ethical Will**: além de selar e abrir no dispositivo, o formulário tem «Email de quem recebe» — com email, a data de abertura passa a ser obrigatória e é o servidor que a cumpre. O cartão de cada carta mostra o estado da entrega, com «Entregar agora»/«Reenviar email» (pede a palavra-passe) e «Retirar entrega». Destruir a carta local retira também a cópia no servidor.

---

## 20. Ilustração de uma memória — `POST /api/v1/illustrate`

A memória é o pedido da imagem: o texto que o autor escreveu vai ao Gemini como prompt e a imagem volta ao browser. Não há prompt técnico para o autor inventar — há um estilo e as palavras dele.

`POST /api/v1/illustrate` (Bearer de utilizador):

```json
{ "texto": "Estávamos os três no quintal quando a água subiu e o balde bateu na pedra.", "estilo": "aguarela" }
```

- `texto`: 12 a 2000 caracteres. É o texto da memória (título e narrativa), tal como aparece no livro.
- `estilo`: `ilustracao` (omissão), `aguarela`, `fotografia`, `tinta`. O servidor acrescenta as regras fixas da casa: uma só cena, **sem texto nem letras na imagem**, sem rostos reconhecíveis de pessoas reais, sem logótipos.
- Resposta `200`: `{ "image": "<base64>", "mimeType": "image/png" }`.

**Nada é guardado no servidor**: nem o texto, nem a imagem. A conversão para JPG e a entrada na memória acontecem no dispositivo (§20.2).

Modelo: `GEMINI_IMAGE_MODEL` (por omissão `gemini-2.5-flash-image`), tempo limite `ILLUSTRATE_GEMINI_TIMEOUT_MS` (60 s). Sem `GEMINI_API_KEY` a rota responde `503 illustrate_unavailable`.

### 20.1 Erros

| Código | HTTP | Quando |
|---|---|---|
| `validation_error` | 422 | texto com menos de 12 ou mais de 2000 caracteres, estilo desconhecido |
| `illustrate_unavailable` | 503 | servidor sem chave do Gemini |
| `illustrate_quota` | 503 | o modelo de imagens está sem quota no fornecedor (não é falha passageira) |
| `provider_timeout` | 504 | a imagem não ficou pronta dentro do tempo |
| `provider_error` | 502 | o fornecedor recusou ou devolveu algo que não é imagem |
| `rate_limited` | 429 | mais de 20 imagens por hora e por utilizador (`illustrate`) |

### 20.2 Cliente

No **Estúdio**, «Ilustrar uma memória»: escolher uma memória do livro (o título e o texto vêm para o campo, e podem ser cortados), escolher o estilo, «Gerar a imagem» (pede a conta ligada ao servidor). Depois a imagem pode ser **descarregada em JPG** (1400 px) ou **posta numa memória do livro** — a fotografia da memória passa a ser a ilustração, no mesmo blob do dispositivo usado para as fotografias; se a memória já tinha imagem, a antiga é substituída (com confirmação).

---

## 21. Perguntas de seguimento — `POST /api/v1/follow-ups`

Depois de contar uma memória — ditada ou escrita — a IA devolve duas ou três perguntas sobre o que foi contado. Servem para lembrar mais, não para avaliar ninguém.

`POST /api/v1/follow-ups` (Bearer de utilizador):

```json
{ "texto": "O meu pai trouxe a bicicleta de Benguela atada ao tejadilho…", "titulo": "A bicicleta azul", "etapa": "Infância", "pergunta": "Conta-me uma tarde." }
```

- `texto`: 40 a 6000 caracteres. É o que a pessoa contou; é a única coisa que o modelo lê.
- `titulo`, `etapa`, `pergunta`: opcionais, contexto curto (o título da memória, a etapa da vida, a pergunta que estava a responder).
- Resposta `200`: `{ "perguntas": ["…", "…", "…"] }` — uma a três, cada uma até 180 caracteres, sem repetições.

**Nada é guardado no servidor**: nem o texto, nem as perguntas. O modelo é instruído a não inventar factos, a não repetir o que já foi dito e a não fazer interpretação nem diagnóstico — só perguntas.

Modelo: `GEMINI_MODEL`, tempo limite `SEGUIMENTO_GEMINI_TIMEOUT_MS` (30 s). Sem `GEMINI_API_KEY` responde `503 follow_up_unavailable`. Consome a quota mensal `seguimentos` do pacote (40 / 150 / 500 em Essencial / Família / Arquivo; licenças antigas, sem a chave, ficam sem limite).

### 21.1 Erros

| Código | HTTP | Quando |
|---|---|---|
| `validation_error` | 422 | texto com menos de 40 ou mais de 6000 caracteres |
| `plan_limit` | 402 | quota `seguimentos` do mês esgotada |
| `follow_up_unavailable` | 503 | servidor sem chave do Gemini |
| `provider_timeout` | 504 | o modelo não respondeu dentro do tempo |
| `provider_error` | 502 | o fornecedor recusou ou devolveu uma lista vazia |
| `rate_limited` | 429 | mais de 40 pedidos por hora e por utilizador (`followUp`) |

### 21.2 Cliente

No formulário de memória, por baixo de «O que aconteceu», há um botão **Ajuda-me a lembrar mais** e, a seguir a cada transcrição, o pedido é feito sozinho. As perguntas aparecem numa lista que se pode ignorar: **não entram na memória nem são gravadas**. «Outras perguntas» volta a pedir. Sem conta ligada, sem ligação ou sem a chave no servidor, aparece uma frase a dizer o que falta e a escrita à mão continua a funcionar.

---

## 22. Exportação do livro — PDF e ePub (no dispositivo)

O livro aprovado ou em edição pode ser descarregado em **PDF** e em **ePub**. A exportação é feita no dispositivo, com o mesmo texto e as mesmas fotografias que a impressão usa: **nada é enviado para o servidor** (o livro de um autor privado continua a existir só onde ele o abriu).

- **PDF**: A4, capa com título, categoria, autor e data; índice; um capítulo por secção, com as fotografias e as legendas; número de página a partir da segunda. Tipos de letra base (`Times-Roman`/`Times-Bold`, WinAnsi), sem fontes embutidas — abre em qualquer leitor e imprime-se sem surpresas.
- **ePub**: um XHTML por capítulo, folha de estilo simples, índice de navegação, imagens em JPEG no próprio ficheiro.
- Fotografias: só entram as que estão em JPEG (as do acervo e as ilustrações guardadas em JPG). O que estiver noutro formato fica de fora e o autor é avisado de quantas ficaram.
- Num livro **privado**, a exportação pede a palavra-passe e decifra os capítulos no dispositivo, como a impressão.
- Não há rota no servidor: a app escreve os ficheiros e usa a mesma guarda de ficheiros do resto («Descarregar PDF», «Descarregar ePub»). A opção **Imprimir** (`window.print()`) mantém-se.

---

## 23. A pergunta da semana — `GET`/`PUT /api/v1/digest`

Uma pergunta por email, à segunda-feira, a quem pedir. É opcional e desliga-se a qualquer momento.

`GET /api/v1/digest` (Bearer de utilizador) → `{ "digest": { "enabled": false, "email": "ana@exemplo.ao", "lastSentAt": "", "nextAt": "2026-12-28T09:00:00.000Z", "enviados": 0 } }`

`PUT /api/v1/digest` com `{ "enabled": true, "email": "outro@exemplo.ao" }`:

- `enabled`: booleano, obrigatório. Ao ligar, a próxima pergunta fica agendada para a **segunda-feira seguinte às 9h UTC** (10h em Luanda). Ao desligar, só se desliga.
- `email`: opcional; sem ele fica o que já estava escolhido ou o email da conta. Tem de parecer um email.

As perguntas rodam por uma lista fixa de 28, sem repetir antes de dar a volta. O envio é feito pelo servidor (`server/src/digest/`), que verifica a cada `DIGEST_CHECK_MINUTES` (30 por omissão) quem já devia ter recebido — no plano gratuito o servidor adormece, por isso o email sai no primeiro acordar depois da hora. Sem SMTP configurado nada sai: a linha fica por enviar e volta a tentar no dia seguinte, sem contar como enviada. O email não tem imagens, nem rastreadores, e diz sempre como desligar.

### 23.1 Cliente

Em **Os meus dados → Uma pergunta por semana**: o estado (ligada/desligada), o email escolhido e a data da próxima; um botão **Quero receber** / **Desligar**. Sem conta ligada ao servidor, a secção explica que é preciso ligá-la.

---

---

## 24. Importar memórias já escritas ou gravadas

Quem já tem a vida num caderno, num documento ou em gravações não a escreve outra vez. O ficheiro é lido, o texto dividido em memórias — e cada uma fica **em rascunho** até o autor a rever e a guardar. Nada é publicado sozinho.

Três rotas, todas com Bearer de utilizador. **Nenhuma guarda o conteúdo**: o que volta é texto e propostas.

### 24.1 Ler um documento — `POST /api/v1/import/extract`

```json
{ "base64": "JVBERi0xLjQK…", "mimeType": "application/pdf", "nome": "memorias.pdf" }
```

- Aceita PDF, DOCX e TXT (o mesmo leitor do §13). Devolve `{ "texto", "truncado", "caracteres" }`, com o texto cortado a 400 000 caracteres.
- Até 12 MB por ficheiro (`IMPORT_MAX_FILE_BYTES`) → `413 payload_too_large`. Um PDF só com imagem volta `422 validation_error` com a explicação de que precisa de ser transcrito.
- Não gasta quota: ler um documento é barato.

### 24.2 Transcrever áudio ou vídeo — `POST /api/v1/import/transcribe`

```json
{ "base64": "…", "mimeType": "video/mp4", "duracaoSegundos": 420 }
```

- Áudio: os formatos do §16. Vídeo: `video/mp4`, `video/webm`, `video/quicktime`, `video/x-m4v`, `video/mpeg` — o modelo lê a **fala**, não descreve as imagens.
- Devolve `{ "texto", "caracteres" }`. Sem fala → `422 voice_empty`; sem chave → `503 transcribe_unavailable`; acima de 12 MB → `413`.
- Gasta a quota `vozMinutos` (é voz para texto), contada como no §16.

### 24.3 Dividir em memórias — `POST /api/v1/import/structure`

```json
{ "texto": "A casa era de adobe…", "origem": "caderno.docx" }
```

- `texto`: 200 a 12 000 caracteres por pedido. Textos maiores são partidos pelo cliente em pedaços que acabam num parágrafo, e cada pedaço é um pedido.
- Resposta `200`: `{ "memorias": [ { "titulo", "etapa", "narrativa", "ano", "mes", "dia", "pessoas", "lugar", "bens", "emocoes", "nota" } ], "truncado", "limite" }` — até 12 memórias por pedido.
- O modelo é instruído a usar as palavras do autor, a não inventar cenas, nomes nem datas, a marcar no `nota` o que ficou incerto, e a respeitar as etapas e emoções conhecidas. O servidor volta a validar: etapa desconhecida cai em «adulto», emoções fora da lista saem, anos fora de 1800–2099 ficam vazios, títulos cortados a 120 e narrativas a 6000 caracteres. Memórias repetidas (mesmo título e mesmo início) saem.
- Sem memórias utilizáveis → `502 provider_error` com uma frase que diz o que fazer. Sem chave → `503 import_unavailable`.
- Gasta a quota `importacoes` do mês (20 / 100 / 300 em Essencial / Família / Arquivo; licenças antigas sem a chave ficam sem limite).

### 24.4 Cliente

Rota **Importar** (`#importar`, grupo Arquivo), em três passos: trazer o conteúdo (ficheiros ou texto colado), dividir em memórias e rever. Os rascunhos vão para a coleção `rascunhos` do perfil — sincronizada com a conta, como o resto — e **não entram no livro, na linha do tempo, no mapa nem na busca** enquanto não forem guardados. Cada rascunho tem título, etapa, data (com a precisão que se souber), narrativa, pessoas, lugar, bens e emoções editáveis, com dois botões: **Guardar no livro** (passa a memória com `source: 'importacao'`) e **Descartar**. Há também «Guardar todos» e «Descartar todos».

---

---

## 25. Biblioteca: livro do zero e livros já escritos

### 25.1 Livro do zero — `POST /api/v1/books` com `categoria: "personalizado"`

Fora das doze categorias, o autor preenche um **formulário editorial** e a IA propõe o índice a partir dele:

```json
{
  "categoria": "personalizado",
  "titulo": "Cartas que nunca enviei",
  "publico": "A minha família",
  "paginas": 40,
  "fontes": ["memorias", "pessoas"],
  "etapas": [],
  "briefing": {
    "tema": "Cartas a pessoas que já morreram.",
    "publico": "A minha família",
    "tom": "literario",
    "formato": "cartas seguidas de uma nota",
    "incluir": "A minha mãe e a minha irmã.",
    "excluir": "Nada do trabalho.",
    "nomes": "Amélia (mãe), Kiala (irmã)"
  }
}
```

- `briefing.tema` é obrigatório (o servidor recusa com `422` sem ele) e o restante é opcional; os campos são cortados a 2000 caracteres (nomes a 800) e `tom` é um de `afetuoso`, `sobrio`, `cientifico`, `conversado`, `literario` — outro valor cai em `afetuoso`.
- O briefing fica guardado com o livro (`books.briefing_json`) e entra em **todos** os prompts: índice, capítulo e «Melhorar». `POST /books/:id/outline` passou a lê-lo do livro, por isso o cliente não o reenvia.
- `GET /books/categories` continua a devolver **doze** categorias: `personalizado` e `importado` são categorias de sistema e não aparecem como capas.

### 25.2 Livro trazido — `POST /api/v1/books/import`

```json
{ "titulo": "A minha vida", "texto": "Capítulo 1\n\nA casa era de adobe…" }
```

- `texto`: 200 a `BOOK_IMPORT_MAX_CHARS` (400 000) caracteres. O cliente lê TXT/Markdown localmente e PDF/DOCX pelo §24.1.
- O servidor divide o texto em capítulos **sem IA**: procura títulos (`Capítulo 3`, `PARTE II`, `# Título`, linhas curtas em maiúsculas) e, se não houver, corta em partes de ~1800 palavras. Um título que seja só «Capítulo 3» fica vazio, para o leitor não escrever «3. Capítulo 3».
- Limites: 25 capítulos (o resto junta-se no último) e 50 livros por utilizador.
- O livro entra com `categoria: "importado"`, `estado: "aprovado"` e os capítulos a `revisto` — é texto do autor, não é escrito nem reescrito pela casa: no ecrã do capítulo não aparecem «Gerar», «Regenerar» nem «Melhorar». Exporta-se em PDF/ePub (§22), imprime-se e partilha-se no Livro Web como qualquer outro.
- Erros: `422 validation_error` (título, texto curto, texto grande, sem texto legível), `401` sem sessão. Limite de 10 por hora (`bookImport`).

### 25.3 Cliente

Na **Biblioteca**, dois botões acima da estante: **Criar um livro do zero** (formulário: título, sobre o que é, para quem, tom, formato, o que entra, o que fica de fora, nomes, extensão, fontes do acervo e etapas) e **Trazer um livro já escrito** (título + ficheiro). O primeiro cria o livro e pede o índice com o briefing; o segundo lê o ficheiro, entrega o texto e volta à estante com o livro novo aberto para leitura.

---

---

## 26. Vídeo-memórias — galeria, transcrição e selo

Uma estante de vídeos na app, organizada por capas como a biblioteca. O vídeo **fica no dispositivo** (blob do perfil, como as fotografias); o que viaja é o áudio, para transcrever, e a cifra, quando o vídeo é selado.

### 26.1 Como os vídeos são guardados

- Colecção `videos` do perfil: `{ id, titulo, data, duracao, mimeType, blobId, posterId, transcricao, memoriaId, selado, criadoEm }`. O `blobId` é o ficheiro; o `posterId` é o primeiro fotograma em JPEG (capa da estante).
- Gravação na app: `getUserMedia({video, audio})` + `MediaRecorder`. O som é gravado **em paralelo** num segundo `MediaRecorder` (32 kbps), para a transcrição não levar o vídeo inteiro.
- Trazer um ficheiro: `video/*` até 300 MB. Para transcrever, se o ficheiro tiver até 12 MB é enviado como está; acima disso o som é extraído no browser (`captureStream` + `MediaRecorder`, reprodução a 4×) antes de ir ao servidor.
- A transcrição usa `POST /import/transcribe` (§24.2) e fica em `videos.transcricao`. «Criar a memória» grava uma memória com `source: "video"` e `videoId`, e o vídeo guarda `memoriaId` — a ligação fica dos dois lados.

### 26.2 Selar um vídeo (Ethical Will com vídeo)

`POST /api/v1/seals` passou a aceitar dois campos novos, além dos do §19:

```json
{
  "…": "kind, recipient, recipientEmail, openDate, sealedAt, sealedBy, envelope, password",
  "titulo": "A tarde no quintal",
  "media": { "mimeType": "video/webm", "envelope": { "v": 1, "alg": "…", "iterations": 310000, "salt": "…", "iv": "…", "ct": "…" } }
}
```

- O `media.envelope` é o **vídeo cifrado no dispositivo** (AES-256-GCM com a mesma palavra-passe do envelope; `aad` = texto de integração da carta + `|video`). O servidor guarda a cifra e nunca vê o vídeo.
- Limites: vídeo até **10 MB** em claro (`ct` até 15 000 000 caracteres em base64) e corpo do pedido até 22 MB. `mimeType` tem de começar por `video/`. Fora disto → `422`.
- O email de boas-vindas e o da data dizem «um vídeo» em vez de «uma carta» quando a carta tem vídeo.
- `GET /api/v1/public/seals/:token/media` devolve `{ mimeType, titulo, aad, envelope }` — **só a partir da data** (`403` antes, `410` se retirada, `404` se a carta não tem vídeo). A página `envelope.html` decifra o ficheiro no browser e mostra-o num leitor.

### 26.3 Cliente

Rota **Vídeos** (grupo Arquivo): estante de capas (fotograma + título + duração + «com/vídeo sem memória» + selo), gravação com a câmara, upload de ficheiros, ecrã do vídeo com o leitor, a transcrição em texto, o botão de criar/abrir a memória, o formulário de selo (destinatário, email, data, palavra-passe) e o apagar.

---

## 27. Árvore das pessoas — famílias, amigos, colegas e outros

- `people` ganhou três campos: `grupo` (`familia` por omissão, `amigos`, `colegas`, `outros`), `parents` (até dois ids de pessoas) e `imageId` (fotografia do cartão).
- A rota **Pessoas** mostra quatro secções: nas **Famílias**, uma árvore por gerações — o nível 0 são as pessoas sem pais na lista, e cada nível seguinte desce pelos filhos, com a linha que liga as gerações. Amigos, colegas e outros aparecem em círculo, com os mesmos cartões.
- Cada cartão é um `<details>`: à vista ficam a fotografia, o nome, a relação e se aparece no Livro; ao abrir, os dados, a filiação («filho(a) de …»), as notas, as memórias ligadas e os botões de editar e apagar.
- Tudo é calculado no dispositivo (`app/src/core/family.js`, funções puras); nada disto passa pelo servidor.

---

---

## 28. Ficheiros na nuvem do sistema — fotografias, áudios e vídeos

Até aqui só o texto sincronizava: fotografias, áudios e vídeos viviam apenas no dispositivo e perdiam-se com ele. Esta secção põe os ficheiros no servidor **cifrados no dispositivo de origem** — o servidor guarda bytes que não consegue abrir.

### 28.1 Rotas

Todas com Bearer de utilizador.

| Rota | O que faz |
|---|---|
| `PUT /api/v1/blobs/:id` | Envia um ficheiro cifrado. **O corpo são os bytes** (`application/octet-stream`), não JSON. Responde `{ blob: { id, bytes, sha256, updatedAt } }`. |
| `GET /api/v1/blobs/:id` | Devolve os bytes cifrados (`application/octet-stream`). `404` se não existir. |
| `GET /api/v1/blobs` | Lista `{ blobs: [{ id, bytes, sha256, mime, updatedAt }], total, ficheiros, limite }` — `total` já inclui o espaço do snapshot cifrado. |
| `DELETE /api/v1/blobs/:id` | Apaga o ficheiro. `204`, ou `404`. |

- `id`: `[A-Za-z0-9_-]{4,120}` (os mesmos ids dos blobs do cliente). Qualquer outro valor é recusado.
- Tamanho por ficheiro: `BLOB_MAX_BYTES` (64 MiB por omissão) → `413 payload_too_large`.
- Quota: a mesma do espaço de sincronização (`users.quota_bytes`, que vem do `armazenamentoGb` do pacote). Soma-se o snapshot e os ficheiros; substituir um ficheiro não conta duas vezes. Fora do limite → `413 quota_exceeded`.
- Limite por hora: 120 envios (`blobUpload`). Os descarregamentos entram no limite geral autenticado.
- Ficam em `BLOBS_DIR/<user_id>/<id>` no disco do servidor, com um índice em `blob_index` (tamanho, sha256). Uma escrita faz-se num ficheiro temporário e muda de nome no fim, para uma falha a meio não deixar lixo.

### 28.2 Como é cifrado (cliente)

`app/src/core/blob-crypto.js` — contentor `LVB1`: cabeça JSON com o IV de cada parte, seguida das partes já cifradas.

- Chave: a da **sincronização** (`config.crypto.key`), não exportável, derivada da frase-passe que só o autor conhece.
- Blocos de 4 MiB, cada um com AES-256-GCM e `aad = "blob:<id>:<n>"` — impede trocar o conteúdo de um ficheiro por outro ou reordenar blocos.
- Um ficheiro só abre com a chave certa **e** com o id certo; um contentor adulterado lança erro em vez de devolver lixo.

### 28.3 Cliente

- `app/src/services/blob-sync.js`: `resumo()`, `enviarFaltam()`, `trazerFaltam()`, `enviar(id)`, `puxar(id)` e o envio em segundo plano. Uma falha num ficheiro não impede os outros.
- O repositório avisa quando nascem blobs (`repo.onBlobs`) e o envio corre em segundo plano; `repo.blob(id)` passa a procurar no servidor quando o ficheiro não está neste dispositivo (`silenciarBlobs` evita que o que desce volte a subir).
- Em **Os meus dados → Ficheiros**: quantos ficheiros há aqui e no servidor, espaço usado e limite, o que falta enviar e trazer, e os botões **Enviar os que faltam** e **Trazer os que faltam**.

### 28.4 Limites desta versão

- Só funciona com a conta ligada e a frase-passe de sincronização dada: sem a chave, nada é enviado (não se guardam ficheiros em claro).
- Os ficheiros **não** entram nas cópias de segurança automáticas do servidor nem no snapshot; a cópia de segurança do dispositivo (§8) continua a levá-los.
- No plano gratuito do Render o disco é efémero: os ficheiros — como a base — desaparecem no deploy. Para isto ser um arquivo a sério, a API precisa de um disco persistente (ou da caixa preta, §25 do documento de produto).

---

*Este contrato (versão 2.7) corresponde à implementação em `server/` (testes em `server/test/`). Alterações ao contrato devem atualizar este ficheiro e o servidor em conjunto.*
