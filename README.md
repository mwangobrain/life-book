# O Livro Vivo v2

Pacote integral do O Livro Vivo v2: cliente local-first (offline por omissão), servidor opcional
(Node + SQLite, sincronização cifrada ponta-a-ponta, licenças Ed25519, Livro Web público) e
empacotamento desktop Tauri v2 para Windows, macOS e Linux.

> **Ajustes de arquitetura aplicados (v1.1):**
> - **Sem "abrir `index.html`"**: o modo portátil é o **executável Tauri** (zip sem instalação). O build
>   IIFE de ficheiro único (`desktop/scripts/build-single-file.mjs`) existe só como fallback limitado
>   (sem PWA, sem sync).
> - **Sync versionado**: o servidor guarda o blob opaco **versionado** e devolve `409` em versão
>   obsoleta; a fusão registo a registo e os **tombstones** vivem dentro do payload cifrado no cliente;
>   a BD nunca tem conteúdo em claro.
> - **Licença Ed25519**: código assinado (`LV2.<payload>.<assinatura>`), verificação **offline** com
>   chave pública no cliente; **nunca tranca dados locais** (memórias, livro, envelopes e exportação
>   funcionam sem licença e sem rede).
> - **Contrato da API** continua a primeira entrega: [`docs/api-contract.md`](docs/api-contract.md) (v1.1).

---

## Conteúdo do pacote

```
livro-vivo-v2/
  app/                      cliente web/desktop (16 rotas, 19 módulos) — inclui o painel de administração
  site/                     site público (HTML/CSS próprios, sem dependências) — oferta, pacotes e pedido
  server/                   servidor Node 20 + SQLite (auth, sync, licenças, Livro Web, camada comercial, testes)
  desktop/                  wrapper Tauri v2, ícones, scripts de portátil, build IIFE
  docs/api-contract.md      contrato da API v1.6 (normativo para o adapter do cliente)
  docker-compose.yml        servidor em contentor (um comando)
  .env.example              variáveis do docker-compose
  scripts/package.mjs       empacotador: gera livro-vivo-v2.zip
  README.md                 este ficheiro
```

---

## 1. Para o utilizador final

### Instalar no computador (Windows, macOS, Linux)

1. Obtenha os instaladores gerados pelo CI (`livro-vivo-linux`, `livro-vivo-windows`, `livro-vivo-macos`)
   ou compile-os: ver §2 "Desktop".
2. Execute o instalador do seu sistema:
   - **Windows**: `.msi` ou `.exe` (NSIS, instala para o utilizador; precisa de WebView2, normalmente já presente).
   - **macOS**: `.dmg` (arraste para Aplicações). Sem certificado Apple, o Gatekeeper pede botão direito > Abrir.
   - **Linux**: `.deb` ou `.AppImage`.
3. Abra **O Livro Vivo**. Funciona **sem internet** desde a primeira utilização.

### Versão portátil (sem instalação)

Descompacte `Livro-Vivo-2.0.0-<os>-portable.zip` e execute `livro-vivo` / `livro-vivo.exe`.
Inclui `LEIA-ME.txt` com requisitos e avisos (WebView2 no Windows, Gatekeeper no macOS).
Os dados ficam na pasta de dados do utilizador — use **Exportar backup** para mudar de computador.

### Usar no browser (PWA, quando disponível)

Servindo `app/` por HTTP(S) (ex.: `npx serve app -l 8099`), o browser pode instalá-la como PWA.
O service worker pré-cacheia só o shell (sem conteúdo do utilizador nem respostas da API).
No Tauri o service worker **não é registado**.

### Modo online (opcional) — sincronização, licença, Livro Web

1. No servidor (ou num computador/VPS com Docker):
   ```bash
   cp .env.example .env       # defina JWT_SECRET e ADMIN_PASSWORD
   docker compose up --build -d
   curl http://127.0.0.1:8787/api/v1/health
   ```
2. Na app: **Configurações > Servidor** → endereço (ex.: `http://127.0.0.1:8787`) → criar conta/entrar →
   definir a frase-passe de sincronização (separada da palavra-passe da conta).
3. **Sem rede ou sem servidor, tudo o resto continua a funcionar.** O indicador mostra
   "offline — N alterações por sincronizar" e sincroniza quando a rede voltar.

### Licença (sem bloquear o que é seu)

- O admin emite códigos em `/api/v1/admin/licenses` (ou painel) — códigos assinados Ed25519; o cliente
  verifica a assinatura **offline** com a chave pública fixada no build e mostra `verified` / `revoked`.
- Sem licença, com licença revogada ou sem rede: **memórias, livro, envelopes selados e exportação funcionam sempre.**

### Escrever, ditar e ler o mapa

- **Perguntas**: além de escrever, podes **gravar a tua voz** ou carregar um áudio, e o texto transcrito entra em «O que aconteceu» para revires (precisa da conta ligada ao servidor; o áudio não fica guardado — contrato §16). Cada memória pode levar **quando aconteceu**, mesmo que só o ano, marcada como aproximada.
- **Mapa emocional**: depois do gráfico, **«O que o mapa mostra»** lê as memórias em palavras — etapas por contar, emoções que regressam, memórias sem emoção marcada ou sem data — e propõe três perguntas por onde continuar. São padrões do que escreveste: não é um diagnóstico.
- **Colaboração à distância**: crias um link, quem tem a memória abre-o no browser (sem conta nem instalação), escreve ou grava a voz, anexa uma fotografia e envia; só entra no livro quando aprovares, e a aprovação agradece por email (contrato §18).
- **Conversa**: um acompanhante para falar do que custa, dentro de um envelope cifrado com palavra-passe própria; o servidor não guarda as mensagens e há apoio imediato à vista quando aparecem sinais de risco (contrato §17).

### Vender licenças (site, pedido e painel)

O ciclo comercial está fechado de ponta a ponta:

1. **Site público** (`site/`): oferta, funcionalidades, pacotes e perguntas frequentes; a aba **Pedir licença**
   recolhe nome, email, telefone, país/cidade, pacote e nome do livro.
2. **Pedido**: o servidor grava o pedido, devolve uma **referência de pagamento** (`PREFIXO-ANO-SEQUÊNCIA`,
   ex.: `LV-2026-00042`) e os dados de pagamento. O cliente descarrega o **comprovativo do pedido**
   (página imprimível) e envia o **comprovativo de pagamento** (PDF ou imagem até 5 MB).
3. **Painel de administração** na app (`#admin`, ou `/admin` quando o alojamento reescreve o caminho):
   lista de pedidos com estados `pedido → comprovativo recebido → pago → aprovado → entregue` (ou `recusado`),
   abrir comprovativo, aprovar — cria a conta com a quota do pacote e emite **um código Ed25519 de um só
   utilizador** —, recusar com nota, CRUD de pacotes, quotas e consumo por conta, reposição de
   palavra-passe e auditoria de todas as ações.
4. **Entrega**: ao aprovar, o servidor cria a conta com palavra-passe temporária e envia as credenciais para
   o email do pedido. **Sem SMTP configurado**, o admin vê a mensagem pronta e o pedido fica «por enviar».

O admin só vê metadados (email, pacote, consumo em bytes, pedidos). O conteúdo do livro continua cifrado
no cliente: a reposição de credenciais repõe o acesso à conta, nunca lê dados.

> **O que falta do lado do negócio:** preencher os dados de pagamento reais (IBAN, entidade, titular) e os
> preços no painel (ou por variáveis de ambiente), e configurar o SMTP. Enquanto não houver SMTP, cada
> aprovação exige copiar a mensagem à mão.

---

## 2. Para developers

### Requisitos

Node 20+ (testado em Node 22), npm; Rust estável só para compilar o Tauri; Docker opcional.

### Cliente (`app/`)

O cliente é construído pelo Claude e entregue em `app/` (HTML + ES modules + `sw.js` + `manifest.webmanifest`).
Para o servir localmente:

```bash
npx serve app -l 8099     # http://127.0.0.1:8099
```

O cliente integra o modo online pelo [`docs/api-contract.md`](docs/api-contract.md):
- `baseUrl` configurável + adapter que degrada silenciosamente sem rede;
- fusão no cliente com registos `{ id, updatedAt, deleted? }` (UUID + `updatedAt`; tombstone vence se mais recente; §4.6);
- chaves separadas por domínio (autenticação, dados/sync, envelope) — nunca a mesma chave;
- deteção de Tauri para **não** registar service worker (`window.__TAURI_INTERNALS__`).

No fingerprint do build (config do cliente), fixar a chave pública Ed25519 obtida uma vez em
`GET /api/v1/license/public-key` (campo `jwk` ou `publicKey` raw 32 bytes em Base64). A chave privada
fica só no servidor.

### Servidor (`server/`)

```bash
cd server
cp .env.example .env
npm ci
npm start          # http://127.0.0.1:8787/api/v1/health
npm test           # 65 testes de integração (node:test)
npm run admin:create -- --email admin@exemplo.ao --password 'password-forte-8+'
```

- Chave Ed25519 de licenças: se `LICENSE_PRIVATE_KEY_PATH` não existir fora de produção é gerada em
  `server/data/keys/license-ed25519-private.pem` (faça backup; sem ela não se emitem licenças).
- Detalhes, variáveis e limitações: [`server/README.md`](server/README.md).

### Site (`site/`)

Ficheiros estáticos, sem compilação:

```bash
cd site && npm run serve     # http://127.0.0.1:8100
cd site && npm test          # 8 testes (node --test)
```

- **Render > Static Site**: Root Directory `site`, Build Command vazia, Publish Directory `.`.
- `site/config.js` guarda o endereço da API (`window.LIVRO_VIVO_API`).
- Acrescentar o endereço do site a `CORS_ORIGINS` no serviço da API.
- Detalhes: [`site/README.md`](site/README.md).

### Desktop (`desktop/`)

```bash
cd desktop
npm install
node scripts/prepare-app.mjs        # copia ../app → dist/ (embutido no binário Tauri)
npm run tauri build                 # .msi/.exe, .dmg, .AppImage/.deb
bash scripts/build-portable.sh      # zip portátil (PowerShell: build-portable.ps1)
npm run build:single-file           # opcional: HTML único IIFE (limitações documentadas)
```

O CI em `.github/workflows/desktop-build.yml` gera os três SOs. Detalhes, matriz do testado/não testado e
limitações: [`desktop/README.md`](desktop/README.md).

### Integração final (zip único)

Com `app/`, `server/`, `desktop/`, `docs/`, `README.md`, `docker-compose.yml` na raiz do pacote:

```bash
node scripts/package.mjs             # gera livro-vivo-v2.zip (valida e exclui node_modules/data/target)
```

Se `app/` ainda não estiver presente: `node scripts/package.mjs --partial` gera `livro-vivo-v2-sem-app.zip`
apenas com servidor, desktop, contrato e documentação.

---

## 3. Segurança e privacidade (resumo)

- **Local-first**: dados do utilizador só em IndexedDB no dispositivo; nada sai sem ação explícita.
- **Sync E2E**: AES-256-GCM cifrado no cliente; o servidor guarda só blob opaco versionado (sem chave, sem
  frase-passe, sem conteúdo em claro). Versões antigas → `409`; fusão por registos + tombstones no cliente.
- **Envelope selado (Ethical Will)**: AES-GCM + PBKDF2 ≥ 310 000 iterações, fechado por omissão; chaves por
  domínio (login, sync, envelope nunca derivam a mesma chave). Palavra-passe perdida é irrecuperável.
- **Licença**: Ed25519 offline; nunca tranca o núcleo local.
- **Livro Web**: publicação explícita do proprietário; servidor filtra o que é publicado; credenciais
  temporárias em hash argon2id; expiração/revogação imediatas; marca de água e bloqueio de impressão
  (dissuasão — não impede captura de ecrã); `noindex`, CSP restritiva.
- **Zero pedidos externos no arranque**: sem CDN, sem fontes web (Georgia + fallback serif do sistema).
- **XSS**: nunca `innerHTML` com dados do utilizador.

---

## 4. Limitações honestas

- **Instaladores Windows/macOS/Linux**: os workflows e configurações estão prontos; **não foram compilados
  nem testados em hardware real neste sandbox** (sem Rust/WebKit; só Linux headless). O CI gera os
  artefactos; falta o smoke test P1-11 em cada SO.
- **macOS**: `.dmg` sem assinatura Apple → Gatekeeper pede aprovação manual. Decisão do Miguel se quer certificado.
- **Windows offline**: o instalador descarrega o WebView2 se faltar; para máquinas sem rede, usar o
  WebView2 Evergreen Standalone Installer previamente.
- **Portátil**: dados no perfil do utilizador, não portáveis sem export/import.
- **IIFE ficheiro único**: sem PWA e sem sync (CORS em `file://`), IndexedDB instável em `file://`.
- **Rate limiting em memória** (reinicia com o processo; multi-instância exigiria Redis).
- **Vida Digital**: a pesquisa automática do nome (Tavily + Gemini, contrato §12) e as fontes próprias
  (links, PDF/DOCX/TXT e texto colado, com proposta de narrativa validada pelo utilizador, contrato §13)
  **só funcionam com `TAVILY_API_KEY` e `GEMINI_API_KEY`** no servidor e a conta ligada na app; sem elas as
  rotas respondem `503` e a app diz o que falta. Cada pesquisa gasta quatro chamadas à Tavily e uma ao Gemini
  (6 por 15 min por utilizador); cada fonte gasta uma extração e uma proposta (10 por hora por utilizador).
  As páginas atrás de início de sessão não são lidas: a app pede para colar o texto à mão.
- **Livros com IA**: as 12 categorias, o índice e os capítulos (contrato §14) escrevem-se com o Gemini —
  **só funcionam com `GEMINI_API_KEY`** no servidor e a conta ligada na app; sem ela as rotas respondem `503 books_unavailable`.
  Cada índice, capítulo ou melhoria é uma escrita completa (5 por hora por utilizador, 45 s de limite).
  No capítulo, **Melhorar** deixa o autor dizer o que quer ali (até 600 caracteres) e/ou colar o seu rascunho
  (até 2500 palavras): a IA reescreve a partir disso, fiel ao acervo e ao que ele escreveu, e o resultado só
  fica guardado quando o autor carrega em Guardar. Os livros privados
  (diário, cartas) são selados no dispositivo: o servidor guarda só a cifra, e sem a palavra-passe do envelope não há
  forma de os abrir. Num livro privado, imprimir ou guardar em ficheiro só inclui os capítulos que abriste nesta sessão.
- **Pagamento automático**, UI multi-perfil (T3), contas de colaborador com scope (fase 3), Android/APK, OCR/IA
  e PDF nativo ficam fora do v2.
- **Envelope selado**: a palavra-passe perdida é irrecuperável (não há chave de recuperação); entregar por fora.
- **Livro Web**: é dissuasão, não proteção contra captura de ecrã.
- **`app/`** é entregue pelo Claude; quando o zip dele chegar, descompactar em `app/` e correr
  `node scripts/package.mjs` para o pacote final `livro-vivo-v2.zip`.

---

## 5. Estrutura do contrato (referência rápida)

| Área | Endpoints |
|---|---|
| Saúde | `GET /api/v1/health` |
| Conta | `POST /api/v1/auth/{register,login,refresh,logout,password}`, `GET /api/v1/auth/me` |
| Sync E2E | `GET /api/v1/sync/meta`, `GET/PUT/DELETE /api/v1/sync/snapshot` (409 em versão obsoleta) |
| Licença | `GET /api/v1/license/public-key`, `POST /api/v1/license/verify` |
| Admin licenças | `GET/POST /api/v1/admin/licenses`, `GET/PATCH/DELETE /api/v1/admin/licenses/:id`, `POST …/reissue-code`, `DELETE …/activations/:deviceId`, `GET /api/v1/admin/stats` |
| Livro Web | `GET/POST /api/v1/book/shares`, `PATCH/DELETE /api/v1/book/shares/:id`, `POST /api/v1/book/public/:id/unlock`, `GET /api/v1/book/public/:id/content`, `GET /book/:id` (HTML) |
| Livros | `GET /api/v1/books/categories` (público), `GET/POST /api/v1/books`, `GET/PATCH/DELETE /api/v1/books/:id`, `POST /api/v1/books/:id/outline`, `POST /api/v1/books/:id/chapters/:n/generate`, `POST /api/v1/books/:id/chapters/:n/improve`, `PATCH /api/v1/books/:id/chapters/:n` (§14) |
| Comercial (público) | `GET /api/v1/public/packages`, `POST /api/v1/license-requests`, `GET /api/v1/license-requests/:id`, `GET …/:id/recibo` (HTML), `POST …/:id/comprovativo` (§15) |
| Admin comercial | `GET /api/v1/admin/license-requests`, `GET …/:id`, `GET …/:id/comprovativo`, `POST …/{pay,approve,reject,resend}`, `GET/POST /api/v1/admin/packages`, `PATCH/DELETE …/packages/:id`, `GET /api/v1/admin/accounts`, `PATCH …/accounts/:id`, `POST …/accounts/:id/reset-password`, `GET/PATCH /api/v1/admin/settings`, `GET /api/v1/admin/audit` (§15) |
| Voz para texto | `POST /api/v1/transcribe` (§16) |
| Conversa segura | `POST /api/v1/conversa` (§17) |
| Vida Digital | `POST /api/v1/vida/search`, `GET /api/v1/vida/searches`, `GET/DELETE /api/v1/vida/searches/:id`, `PATCH /api/v1/vida/findings/:id` (§12); `GET/POST /api/v1/vida/sources`, `GET/PATCH/DELETE /api/v1/vida/sources/:id`, `POST …/approve`, `POST …/reject`, `GET …/:id` (§13) |

Contrato completo, códigos de erro e regras de validação: [`docs/api-contract.md`](docs/api-contract.md).
