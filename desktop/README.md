# Desktop — O Livro Vivo v2 (Tauri v2)

Envolve o cliente web (`../app/`) num executável nativo para Windows, macOS e Linux.
O modo **portátil** é o executável Tauri num zip sem instalação — **não** se promete "abrir `index.html`"
(com ES modules em `file://` o browser bloqueia por CORS e o IndexedDB é instável).

## Estrutura

```
desktop/
  src-tauri/
    Cargo.toml, build.rs, tauri.conf.json
    src/main.rs, src/lib.rs          janela Tauri mínima (sem plugins extra)
    capabilities/default.json        permissões mínimas (core:default)
    icons/                           32/128/256/512, .ico, .icns e splash.png
  scripts/
    prepare-app.mjs                  copia ../app → dist/ (embutido no binário)
    build-portable.sh / .ps1         zip portátil (sem instalação)
    build-single-file.mjs            fallback IIFE (esbuild) — opção limitada
    README-PORTABLE.txt              folha que vai dentro do zip portátil
  package.json                       devDependencies: @tauri-apps/cli, esbuild
  ../.github/workflows/desktop-build.yml   CI Windows/macOS/Linux
```

## Pré-requisitos

- **Node 20+** (para `prepare-app.mjs`, `npm run build:single-file` e CLI Tauri).
- **Rust estável** + `cargo` (o Tauri compila o binário nativo).
- Linux (Ubuntu/Debian): `sudo apt install libwebkit2gtk-4.1-dev libgtk-3-dev libappindicator3-dev librsvg2-dev patchelf build-essential libssl-dev libayatana-appindicator3-dev`
- Windows: **WebView2 Runtime** (Windows 10/11 normalmente já o tem; o instalador usa
  `downloadBootstrapper`, ou seja, precisa de rede na primeira instalação do WebView2;
  para máquinas offline veja "Limitações").
- macOS: Xcode Command Line Tools.

## Comandos

```bash
cd desktop
npm install                    # instala CLI Tauri e esbuild (uma vez)
node scripts/prepare-app.mjs   # copia ../app para dist/ (falha claro se app/ não existir)
npm run tauri dev              # desenvolvimento (use também um servidor estático em :8099 para o devUrl)
npm run tauri build            # instaladores: .msi/.exe (Win), .dmg (macOS), .AppImage/.deb (Linux)

# Portátil (zip sem instalação, executável Tauri)
bash scripts/build-portable.sh             # Linux/macOS
powershell -File scripts/build-portable.ps1  # Windows
SKIP_BUILD=1 bash scripts/build-portable.sh  # só empacota binário já compilado

# Fallback limitado: um ficheiro HTML (IIFE esbuild), sem PWA e sem sync
npm run build:single-file      # gera dist-single/O-Livro-Vivo-2.0.0-offline.html
```

Os artefactos ficam em `src-tauri/target/release/bundle/` (instaladores),
`dist-portable/Livro-Vivo-2.0.0-<os>-portable.zip` (portátil) e
`dist-single/O-Livro-Vivo-2.0.0-offline.html` (IIFE).

## Contrato com o cliente (`app/`)

- O cliente é copiado para `desktop/dist/`; `tauri.conf.json` aponta `frontendDist: "../dist"`.
  O build do Tauri **não** usa o `index.html` a partir de `file://`: os assets vão embutidos no binário
  e servidos pelo protocolo próprio do Tauri (`tauri://localhost` / `http://tauri.localhost`).
- **Service worker só em browser/PWA**: o cliente deve detetar o ambiente Tauri
  (`window.__TAURI_INTERNALS__` ou `window.isTauri`) e **não** registar `sw.js` nesse caso.
- **CSP** em `tauri.conf.json`: apenas `self`, `data:`/`blob:` (áudio/imagens do IndexedDB),
  `ipc:`/`http://ipc.localhost` (IPC Tauri) e `http://127.0.0.1:8787` + `https://*` para o servidor
  opcional configurado pelo utilizador. Sem CDN nem fontes web.
- Origem Tauri já está em `CORS_ORIGINS` por omissão do servidor: `http://tauri.localhost`,
  `https://tauri.localhost`, `tauri://localhost`.
- O ponto de partida do cliente deve ser `dist/index.html` (o mesmo `index.html` servido no browser).

## CI (GitHub Actions) — `.github/workflows/desktop-build.yml`

Corre em `workflow_dispatch` ou tags `v*`, em três runners (ubuntu-22.04, windows-latest, macos-latest):

1. instala Node 20, Rust e dependências de sistema;
2. `npm install` em `desktop/`;
3. `tauri-apps/tauri-action@v0` (`projectPath: desktop`) → `.msi`/`.exe` (NSIS), `.dmg`, `.AppImage`/`.deb`;
4. `build-portable.sh`/`.ps1` → zip portátil;
5. `build:single-file.mjs` (não bloqueia) → HTML IIFE;
6. publica artefactos como `livro-vivo-linux`, `livro-vivo-windows`, `livro-vivo-macos`.

## Matriz do que foi testado / não testado

| Item | Estado neste sandbox (Linux, sem Rust) |
|---|---|
| `prepare-app.mjs` com app de teste (cópia, exclusões) | **Testado** |
| `tauri.conf.json`, `package.json`, `capabilities` (JSON válido) | **Testado** (parse/validação) |
| `build-portable.sh` / `.ps1` e workflow YAML (sintaxe) | **Testado** (node --check / YAML parse) |
| Ícones 32/128/256/512, `.ico`, `.icns`, `splash.png` | **Gerados** com PIL |
| Compilação Rust/Tauri e instaladores `.msi`/`.exe`/`.dmg`/`.AppImage`/`.deb` | **Não testado aqui** — sem toolchain Rust/WebKit no sandbox; o CI gera os artefactos |
| Smoke test em Windows/macOS/Linux real | **Não testado** — precisa de máquina real ou VM; use os artefactos do CI |
| `build-single-file.mjs` | **Testado** com app de teste + esbuild (bundle IIFE, inline CSS, remoção do manifest); build real depende do `app/` entregue pelo Claude |

Por isso: quem receber o pacote deve correr o CI (ou `npm run tauri build` numa máquina com Rust) para obter
os instaladores e confirmar o smoke test P1-11 em cada SO.

## Limitações honestas

- **Windows offline**: o instalador usa o bootstrapper do WebView2 (precisa de rede se a máquina não tiver
  WebView2). Para máquinas sem rede, inclua previamente o WebView2 Evergreen Standalone Installer da Microsoft.
- **macOS sem certificado Apple**: o `.dmg` não é notarizado; o Gatekeeper exige botão direito > Abrir
  (ou "Abrir mesmo assim" em Definições > Privacidade e Segurança). A assinatura/notarização é decisão do Miguel.
- **Windows sem certificado de assinatura**: SmartScreen pode avisar na primeira execução.
- **Portátil (Tauri)**: dados ficam na pasta de dados do WebView (perfil do utilizador), não junto ao
  executável; o utilizador deve usar Exportar/Importar backup para mudar de computador.
- **Ficheiro único IIFE**: sem PWA/service worker, sem sync (CORS em `file://`), IndexedDB instável em
  `file://` em alguns browsers — é um fallback, não o caminho principal.
- **Splash**: `src-tauri/icons/splash.png` é a imagem de arranque fornecida; o Tauri v2 não tem splash
  nativo por configuração — se o cliente tiver ecrã de carregamento, é aí que aparece.
