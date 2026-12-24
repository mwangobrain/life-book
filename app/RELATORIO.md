# Relatório: cliente web, primeira passagem

## Feito

| Módulo                                    | Estado                                                                                                   |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Entrada e perfil                          | Nome, nascimento, estado civil, signo opcional; PBKDF2; atualiza os hashes da v1 no primeiro login       |
| Início                                    | Régua da vida proporcional às idades, números, memórias recentes                                         |
| Linha do tempo                            | Cinco etapas, emoções mais presentes, "Estás aqui"                                                       |
| Perguntas e memórias                      | 40 perguntas, rascunho enquanto a sessão está aberta, edição, fotografia; seletor de etapa corrigido     |
| Mapa emocional                            | Gráfico SVG, frequências, biografia; a pulsação respeita o movimento reduzido                            |
| O Livro                                   | Capítulos I a V, com fotografias                                                                         |
| Busca                                     | Todos os campos, sem depender de acentos                                                                 |
| Ethical Will (T1) e Cápsula do tempo (T4) | Vários envelopes cifrados, fechados por omissão                                                          |
| Colaboração                               | Aprovação do principal; o âmbito por etapa é aplicado                                                    |
| Áudio                                     | Gravar, ouvir, guardar, apagar                                                                           |
| Vida digital                              | Sete blocos com notas, comparação com o perfil                                                           |
| Estúdio                                   | Quatro ferramentas, com antes e depois                                                                   |
| Licença                                   | Demonstração, assinatura Ed25519 confirmada no dispositivo, ativação e revogação online, 30 dias offline |
| Pessoas (T5)                              | Cada pessoa só entra no Livro por escolha explícita                                                      |
| Bens (T6)                                 | Fotografia por bem, na lista e no Livro                                                                  |
| Impressão                                 | A4, só o livro, um capítulo por página nova                                                              |
| Publicação e Livro Web                    | Guia, partilhas com prazo e revogação por capítulo                                                       |

Além dos módulos: esquema multi-perfil, migração da v1, cópia de segurança com ou sem palavra-passe, sincronização cifrada, PWA instalável.

## Verificado

- `npm run check`: lint, formatação e 77 testes.
- `npm run test:e2e`: 25 percursos em Chrome no Linux. Incluem as rotas todas offline com o servidor desligado, dois browsers a sincronizar, migração da v1, axe (WCAG AA) a 1280 e 390 px, impressão e fluxo principal só com teclado.
- `npm run test:server`: o adapter contra o `server/` do Engineer (contrato v1.1), com conta, sincronização com conflito e 409, renovação de sessão, licença assinada com limite e revogação, e Livro Web. Corre em Node, por isso não cobre o CORS num browser.

## Por verificar

- **Outros browsers e sistemas:** Firefox, Safari, Edge e o WebView do Tauri não foram testados. Leitores de ecrã também não.
- **v1 real:** o código original não está disponível. Os dados de teste seguem a especificação, e a ordem do sal no hash antigo não está documentada: aceitam-se seis combinações.

## Falta ou difere do pedido

1. **Chave pública das licenças por preencher** em `src/config.js`. É a do servidor de produção, que ainda não existe. Sem ela, a primeira verificação exige rede e confia na chave do servidor indicado.
2. **Sistema visual v2 e modo escuro** ficam para a segunda passagem.
3. **Fotografias e gravações não sincronizam.** O contrato só prevê um snapshot até 8 MiB.
4. **O Livro Web** publica por capítulos I a V, e não pelos domínios de vida (Família, Educação…), que dependem do T10.
5. **Ethical Will da v1:** o texto antigo estava sem proteção e continua assim no dispositivo até o autor o selar; o ecrã do Ethical Will pede-lhe que o faça.
6. Continuam fora: vários perfis na interface, transcrição, OCR, contas de colaborador e PDF nativo. (A pesquisa automática da Vida digital deixou de estar em falta: ver `docs/api-contract.md` §12.)

## Para a integração desktop

Ensaiei `scripts/package.mjs`, `prepare-app.mjs` e `build-single-file.mjs` com esta pasta. Os dois primeiros funcionam. Há dois ajustes a fazer em `desktop/`:

1. **Ficheiro único:** abre em branco, porque a CSP do `index.html` bloqueia scripts em linha. O script de build deve retirar a `<meta http-equiv="Content-Security-Policy">`; com ela retirada, a aplicação arranca em `file://`.
2. **Exportar ficheiros no Tauri:** os plugins `dialog` e `fs` não estão ativos, por isso a cópia de segurança depende do download do WebView, que não foi testado. Ver "Integração no Tauri" no README.
