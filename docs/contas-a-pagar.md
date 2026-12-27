# Contas a pagar — O Livro Vivo

Registo vivo do que custa dinheiro todos os meses, do que está pendente e do que depende de
activar. Valores em USD salvo indicação; câmbio de trabalho: **1 USD ≈ 1.000 Kz** (a confirmar).

Última revisão: 2026-12-27.

## 0. Regra de alojamento

Decidido em 27/12/2026: **em produção nada corre no plano gratuito.** O plano gratuito do Render
serve só para desenvolvimento e demonstrações (adormece e apaga o disco a cada deploy). Em
produção: serviços pagos, disco persistente e cópias de segurança. O espaço de sincronização dos
pacotes fica como está — 1 / 5 / 20 GB (Essencial / Família / Arquivo).

## 1. Infraestrutura de produção (mensal)

| Serviço | Para quê | Custo | Estado |
|---|---|---|---|
| Render Web Service — API | servidor da API (`livro-vivo-api`) | 7 USD/mês (Starter, 512 MB); 25 USD/mês (2 GB) quando a carga pedir | a contratar quando o desenvolvimento fechar |
| Render disco persistente | base SQLite, ficheiros cifrados (§28), chaves de licença, comprovativos; mínimo 1 GB | 0,25 USD/GB/mês | **obrigatório** — sem disco, base e ficheiros desaparecem no deploy |
| Render Static Site — app e site | app (`livro-vivo-app`) e site público (`livro-vivo-site`) | 0 | feito |
| Domínio `.com` | endereço do produto | ~12 USD/ano (≈ 1 USD/mês) | a pagar |
| Cópias de segurança | cópia diária do disco para fora do Render | R2 a 0,015 USD/GB/mês, ou o destino que se escolher | a decidir com o disco |
| Resend (email) | agradecimentos, convites, credenciais, cartas | 0 → 20 USD/mês (3.000 → 50.000 emails) | depende do volume |
| Tavily (pesquisa) | Vida Digital | 0,008 USD por crédito (4 por pesquisa) | por uso |
| Gemini (texto) | Vida Digital, livros, conversa, voz | 0,25 / 1,50 USD por milhão de tokens (Flash) | por uso |

**Base de dados:** hoje é SQLite no disco do serviço — não precisa de Postgres gerido. Um Postgres
(6 USD/mês + 0,30 USD/GB) só passa a fazer sentido se for preciso mais de uma instância da API; um
serviço com disco persistente não escala para várias instâncias.

**Ficheiros (§28):** ficam no disco do servidor, cifrados no dispositivo. O disco é simples, mas
prende a API a uma instância e cresce a 0,25 USD/GB. O Cloudflare R2 custa 0,015 USD/GB e não cobra
saída — passa a compensar quando o volume de ficheiros crescer (a partir de algumas centenas de GB,
ou quando houver mais de uma instância). Exige alteração no servidor, que ainda não está feita.

### 1.1 Conta de arranque (sem consumo de IA)

| Rubrica | USD/mês |
|---|---|
| API Starter | 7,00 |
| Disco 5 GB (base + primeiros ficheiros) | 1,25 |
| Domínio | 1,00 |
| **Total fixo** | **9,25** (≈ 9.250 Kz) |
| Resend (se sair do gratuito) | até 20,00 |

Ou seja: **9–29 USD/mês (≈ 9.000–29.000 Kz)** de infraestrutura fixa, mais o consumo variável de
Tavily e Gemini da secção 3.

### 1.2 Disco: quanto é preciso

O pior caso é o disco cheio: um cliente no Arquivo pode guardar 20 GB. Como referência, 100 clientes
com o Arquivo cheio são 2.000 GB (500 USD/mês em disco do Render — aí o R2 é obrigatório). Para
arrancar, 5 GB chegam: a base é pequena e as quotas só enchem com uso real. Vigiar o espaço em
`Os meus dados → Ficheiros` e no painel do Render, e subir o disco antes de 80% de ocupação.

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

## 5. Melhorias sem custo novo

Alterações que não mexem na conta, registadas para a lista não perder o fio:

- 2026-12-27 — Linha do tempo em estantes: uma prateleira por etapa (Infância a Maturidade) e uma capa por memória. A capa usa a fotografia do acervo ou o fotograma do vídeo; sem eles, é desenhada no dispositivo (cor da etapa e a inicial do título). Nenhuma chamada a serviços pagos.
- 2026-12-27 — Busca em estantes: os resultados aparecem em capas agrupadas por etapa, com o trecho que casou debaixo de cada capa (a palavra procurada marcada). A capa é a mesma peça da linha do tempo (`app/src/ui/memory-cover.js`) — fotografia, fotograma do vídeo ou capa desenhada. Sem custo novo.
- 2026-12-27 — Início: «Escritas há pouco» em estante — a última memória em capa grande com o princípio da narrativa e «Reler a memória», as anteriores em capas (até 6). No telemóvel o destaque empilha. Também se corrigiu o véu das capas com fotografia, que estava por baixo da imagem. Sem custo novo.
- 2026-12-27 — Bens materiais em cartões: grelha de cartões com a fotografia do bem em cima (ou a inicial sobre a cor da categoria), estado, categoria, data, valor, três linhas da história e as acções; linha de contagem com quantos têm fotografia. Continua tudo no dispositivo. Sem custo novo.
