# Livro Vivo — Site

Landing page do **Livro Vivo**, o livro de memórias pessoais que funciona offline, é cifrado ponta a ponta no dispositivo e exportável em PDF e ePub.

Página única (single-page) em **HTML autónomo**: todo o CSS e as ilustrações (SVG) estão embutidos no ficheiro — sem dependências externas, sem frameworks, sem build.

## Estrutura do projeto

```
livro-vivo-site/
├── index.html      # A página completa (abrir diretamente no navegador)
├── README.md       # Este ficheiro
├── LICENSE         # Licença MIT
└── .gitignore
```

## Ver localmente

Abre o `index.html` com um duplo clique, ou arrasta-o para o navegador. Não precisa de servidor.

Opcionalmente, com Python:

```bash
python3 -m http.server 8000
# depois abre http://localhost:8000
```

## Secções da página

1. **Hero** — "As tuas memórias, num livro que fica" + mockup da aplicação
2. **A resposta curta** — resumo do que se pode fazer
3. **Benefícios** — 3 cartões (diz antes de polir, traz a foto, um gesto de cada vez)
4. **Como funciona** — 4 passos, da licença ao livro
5. **Funcionalidades em destaque** — perguntas por etapas, linha do tempo/mapa emocional, árvore das pessoas
6. **Ferramentas** — IA (índice e capítulos), voz, vídeo-memórias, fotografias, importação, envelopes selados
7. **Livro Web para a família** — partilha com credenciais temporárias
8. **Do rascunho ao livro** — capa, PDF e ePub, envelopes selados
9. **App ou browser?** — comparação dos dois espaços de trabalho
10. **Pacotes** — Essencial / Família / Arquivo, com limites e preços em Kz
11. **Caixa preta** — o arquivo da família em casa
12. **Testemunhos**
13. **Perguntas frequentes** — acordeão com 12 perguntas
14. **Pedir licença** (`#pedido`) — passo a passo + formulário

## Publicar no GitHub Pages

1. Cria um repositório no GitHub (ex.: `livro-vivo-site`)
2. Envia estes ficheiros para a branch `main`
3. No GitHub: **Settings → Pages → Build and deployment → Source: Deploy from a branch → Branch: `main` / (root) → Save**
4. Em 1–2 minutos o site fica disponível em `https://SEU-UTILIZADOR.github.io/livro-vivo-site/`

## Notas antes de publicar

- Os **testemunhos são conteúdo de demonstração** — substitui por avaliações reais.
- O formulário **"Pedir licença" é apenas front-end** (mostra uma mensagem de confirmação). Para receber pedidos de verdade, liga-o a um serviço de formulários (Formspree, Netlify Forms, Google Forms) ou ao teu backend.
- Os **preços em Kz e os limites dos pacotes** refletem a informação atual do site `livro-vivo-site.onrender.com` — atualiza aqui quando mudarem.

## Licença

MIT — ver o ficheiro [`LICENSE`](LICENSE).
