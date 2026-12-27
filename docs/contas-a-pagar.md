# Contas a pagar — O Livro Vivo

Registo vivo do que custa dinheiro todos os meses, do que está pendente e do que depende de
activar. Valores em USD salvo indicação; câmbio de trabalho: **1 USD ≈ 1.000 Kz** (a confirmar).

Última revisão: 2026-12-27.

## 1. Já a pagar (mensal)

| Serviço | Para quê | Custo | Estado |
|---|---|---|---|
| Render Web Service (API) | servidor da API | 7 USD/mês (Starter) | a pagar — o plano gratuito adormece e apaga a base a cada deploy |
| Render Postgres | base de dados | 6 USD/mês | a pagar |
| Domínio `.com` | endereço do produto | ~12 USD/ano | a pagar |
| Resend (email) | agradecimentos, convites, credenciais, cartas | 0 → 20 USD/mês (3.000 → 50.000 emails) | depende do volume |
| Tavily (pesquisa) | Vida Digital | 0,008 USD por crédito (4 por pesquisa) | por uso |
| Gemini (texto) | Vida Digital, livros, conversa, voz | 0,25 / 1,50 USD por milhão de tokens (Flash) | por uso |
| Cloudflare R2 (media) | fotografias e áudio fora do dispositivo | 0,015 USD/GB, sem custo de saída | quando ligado |

## 2. Pendente de activar

| Serviço | Para quê | Custo estimado | O que falta |
|---|---|---|---|
| **Gemini — imagens** (`gemini-2.5-flash-image`) | ilustrar uma memória a partir do texto (§20) | **~0,039 USD por imagem** (≈ 39 Kz) — confirmar na tabela do fornecedor | a chave actual devolve `429` (sem quota) para o modelo de imagens; é preciso activar facturação/quota em ai.google.dev |
| SMTP Gmail (palavra-passe de aplicação) | enviar cartas do Ethical Will e emails da app sem depender do Resend | 0 | palavra-passe de aplicação (`SMTP_PASS`) no Render |
| Azure Artifact Signing | assinar instaladores Windows | 9,99 USD/mês (5.000 assinaturas) | só quando houver instaladores |
| Gateway EMIS/GPO | receber pagamentos por transferência/referência | comissão por operação, negociada com o banco | contrato com o banco |

**Nota sobre as imagens:** com facturação activa, uma imagem custa ~0,039 USD. No pacote Família
(10 ilustrações/mês) o custo máximo por utilizador é ~0,39 USD/mês; no Arquivo (40/mês), ~1,56
USD/mês. A quota mensal existe precisamente para este custo não crescer sem tecto.

## 3. Custos por utilizador e o que os limita

O que custa dinheiro a cada uso tem limite mensal por pacote (§15.9). Por utilizador activo e
mês, o pior caso é:

| Funcionalidade | Custo unitário (aprox.) | Essencial | Família | Arquivo |
|---|---|---|---|---|
| Pesquisas da Vida Digital | 0,032 USD (4 créditos Tavily + triagem) | — | 10 → 0,32 | 50 → 1,60 |
| Livros com IA | ~0,30 USD por livro (índice + capítulos) | — | 1 → 0,30 | 4 → 1,20 |
| Ilustrações | 0,039 USD | — | 10 → 0,39 | 40 → 1,56 |
| Voz para texto | ~0,02 USD por 10 min | 15 min → 0,03 | 60 → 0,12 | 300 → 0,60 |
| Conversa | ~0,01 USD por 10 mensagens | 30 → 0,03 | 200 → 0,20 | 2.000 → 2,00 |
| Emails (Resend) | ~0,0004 USD | 1 | 5 | 20 |

Pior caso de custo variável por utilizador: **0,06 USD/mês** (Essencial), **1,33 USD/mês**
(Família), **6,96 USD/mês** (Arquivo) — contra 25/62,5/100 USD de receita mensal equivalente
(ano a dividir por doze). A margem bruta cobre infraestrutura partilhada mesmo com todos os
limites esgotados.

## 4. Receita

| Pacote | Anual | Mensal (+10%) | Mensal equivalente do anual |
|---|---|---|---|
| Essencial | 300.000 Kz | 27.500 Kz | 25.000 Kz |
| Família | 750.000 Kz | 68.750 Kz | 62.500 Kz |
| Arquivo | 1.200.000 Kz | 110.000 Kz | 100.000 Kz |

Sem renovação automática: a licença vale um ano (ou um mês) e a app avisa antes de expirar.
