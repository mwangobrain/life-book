# O Livro Vivo v2: cliente web

Aplicação offline-first em JavaScript (ES2020, módulos nativos), sem framework, sem bundler e sem dependências em execução. As dependências npm servem só para lint e testes.

## Correr

Precisa de Node 20 ou mais recente.

```bash
npm start
```

Abre <http://127.0.0.1:8099>. Não é preciso `npm install` para usar a aplicação. Qualquer servidor estático serve (por exemplo `python3 -m http.server 8099`). Abrir `index.html` com duplo clique não funciona: os browsers bloqueiam módulos em `file://`.

Para instalar, usa o ícone de instalação na barra de endereço do Chrome ou do Edge. Em produção, a instalação e o modo offline exigem HTTPS (`localhost` e `127.0.0.1` são exceções).

## Desenvolver e testar

```bash
npm ci
npm run check      # ESLint, Prettier e Vitest
npm run test:e2e   # percurso completo num Chrome real (CHROME_PATH indica outro caminho)
npm run test:server -- ../server   # contra o servidor real (depois de npm ci em server/)
npm run build      # volta a gerar sw.js
```

**Corre `npm run build` depois de qualquer alteração em `src/`, `assets/`, `index.html` ou no manifest.** É isso que dá uma versão nova ao service worker; sem esse passo, quem já instalou continua a ver a versão antiga.

## Estrutura

| Pasta                   | Conteúdo                                                                          |
| ----------------------- | --------------------------------------------------------------------------------- |
| `src/core/`             | Funções puras: esquema, fusão, cifra, envelopes, livro, busca, datas, migração v1 |
| `src/storage/`          | IndexedDB, repositório, preferências, passagem da v1                              |
| `src/services/`         | API, sincronização, licença, diferenças entre browser e Tauri                     |
| `src/features/`         | Um ficheiro por módulo                                                            |
| `src/ui/`               | DOM seguro, formulários, diálogos, moldura                                        |
| `assets/css/tokens.css` | Tokens de design; o resto do CSS só usa os papéis definidos aqui                  |
| `docs/api-contract.md`  | Contrato da API usado pelo adapter                                                |

## Dados

- Tudo vive na base IndexedDB `livroVivo`. Cada registo tem a chave `[profileId, id]`.
- `localStorage` guarda só a última rota; `sessionStorage`, só o id do perfil com sessão aberta.
- Para mudar a estrutura da base, acrescenta uma função ao fim de `MIGRATIONS` em `src/storage/db.js`.
- Os dados de `livroVivo:v1` são convertidos no primeiro arranque, na mesma origem (protocolo, endereço e porta). O original fica guardado antes da conversão. Noutra origem, um ficheiro com o JSON de `livroVivo:v1` pode ser restaurado em "Os meus dados" (sem os áudios).
- A composição do **Álbum ilustrado** (fotografias escolhidas, capítulo e legenda) fica só neste dispositivo, em `album:<perfil>:<livro>`; o servidor continua a guardar apenas o texto do livro e a cópia de segurança não leva essa composição.

## Segurança

| Uso                           | Derivação                                       | Separação                               |
| ----------------------------- | ----------------------------------------------- | --------------------------------------- |
| Entrada                       | PBKDF2-SHA-256, 600 000 iterações               | prefixo de sal `livro-vivo/auth/v1`     |
| Envelopes e cópias protegidas | PBKDF2-SHA-256, 600 000, AES-256-GCM            | prefixo de sal `livro-vivo/envelope/v1` |
| Sincronização                 | PBKDF2-SHA-256, 310 000 (contrato), AES-256-GCM | frase-passe própria                     |

- A palavra-passe de entrada é uma barreira de acesso e **não cifra** as memórias no disco. Só os envelopes ficam cifrados.
- Destinatário, data, autor e tipo do envelope estão autenticados: alterá-los impede a abertura.
- A data de abertura é um pedido, não um bloqueio criptográfico.
- Palavras-passe de envelopes e de cópias não têm recuperação.
- A chave de sincronização fica no dispositivo como `CryptoKey` não exportável. A frase-passe não é guardada.
- O ESLint proíbe `innerHTML`, `outerHTML`, `insertAdjacentHTML` e `document.write`; a CSP bloqueia código externo e em linha.

## Licenças

Os códigos são assinados com Ed25519 (contrato v1.1). Antes de distribuir, copia o `publicKey` de `GET /api/v1/license/public-key` do servidor de produção para `src/config.js` e corre `npm run build`. Com a chave fixada, um código é confirmado sem rede e fica à espera de ativação. Sem ela, a aplicação usa a chave que o servidor indicado devolver, por isso a primeira verificação exige rede.

A ativação vale 30 dias offline. Com rede, é repetida no máximo uma vez por dia e aplica revogações. Nada local depende da licença.

## Sincronização

Fusão registo a registo por `updatedAt`. As eliminações são marcas (tombstones). Se o mesmo registo mudou nos dois lados, fica a versão mais recente e a outra aparece em "Os meus dados", em "Versões guardadas". Um `409` provoca nova fusão e novo envio. A ordem depende do relógio de cada dispositivo.

Fotografias e gravações não são sincronizadas (o contrato limita o snapshot a 8 MiB). Vão na cópia de segurança.

## Integração no Tauri

- `frontendDist` pode apontar para uma cópia desta pasta sem `node_modules`, `tests` e `scripts`.
- O service worker não é registado dentro do Tauri.
- Para exportar ficheiros com a janela "Guardar como", ativa `withGlobalTauri` e os plugins `dialog` e `fs`, com permissão para `dialog.save` e `fs.writeFile` no caminho escolhido. Sem eles, é usado o download normal do WebView.
- Se o Tauri tiver CSP própria, tem de permitir `connect-src` para o servidor e `blob:` em `img-src` e `media-src`.
- Para gravar áudio no macOS é preciso `NSMicrophoneUsageDescription`.
