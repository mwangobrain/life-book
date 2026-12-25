# Site público do O Livro Vivo

Página de produto com a oferta, os pacotes, as perguntas frequentes e o formulário «Pedir licença».
HTML e CSS próprios, sem dependências, sem compilação: são ficheiros estáticos.

```
site/
  index.html          página única (produto, pacotes, perguntas, pedido)
  config.js           endereço da API (window.LIVRO_VIVO_API)
  assets/site.css     estilos do site (independentes do tokens.css da app)
  assets/site.js      formulário, pedido, recibo e comprovativo
  test/site.test.js   testes do formulário e do cliente da API
```

## Publicar (Render, Static Site)

1. **New > Static Site**, repositório `mwangobrain/life-book`, branch `main`.
2. **Root Directory:** `site` · **Build Command:** (vazio) · **Publish Directory:** `.`
3. Depois do primeiro deploy, copiar o endereço do site (ex.: `https://livro-vivo-site.onrender.com`).
4. No serviço **API** (Render), acrescentar ao `CORS_ORIGINS` o endereço do site, separado por vírgulas.
5. Em `site/config.js`, confirmar `window.LIVRO_VIVO_API` com o endereço da API
   (`https://livro-vivo-api.onrender.com`). É o único sítio onde o endereço aparece.

## Pré-visualizar localmente

```bash
cd site && npm run serve        # http://127.0.0.1:8100
```

Para falar com um servidor local, apontar `config.js` a `http://127.0.0.1:8787` e incluir
`http://127.0.0.1:8100` no `CORS_ORIGINS` do servidor.

## Testes

```bash
cd site && npm test             # node --test, sem dependências
```

Cobrem a validação do formulário, a formatação de preços e estados, a verificação do
comprovativo (tipo e 5 MB) e as chamadas do cliente (pedido, estado, recibo, upload).

## O que a página faz

- Pacotes lidos de `GET /api/v1/public/packages` (só os ativos). Preço 0 aparece como
  «Preço a combinar».
- O formulário envia `POST /api/v1/license-requests` e mostra a referência de pagamento e os
  dados de IBAN/entidade/titular definidos no painel de administração.
- «Descarregar comprovativo do pedido» abre o recibo imprimível do servidor
  (`GET /api/v1/license-requests/:id/recibo?token=…`), pronto a imprimir ou guardar em PDF.
- O comprovativo de pagamento (PDF/PNG/JPEG/WebP até 5 MB) vai por `POST …/comprovativo` com o
  token do pedido; o servidor confirma o tipo pelos bytes.
