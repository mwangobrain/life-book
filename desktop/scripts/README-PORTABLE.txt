O LIVRO VIVO v2 — VERSÃO PORTÁTIL (sem instalação)
==================================================

1. Descompacte esta pasta para onde quiser (ex.: Ambiente de Trabalho ou uma pen USB).
2. Execute `livro-vivo` (Linux/macOS) ou `livro-vivo.exe` (Windows).

Não precisa de instalação nem de internet. Os seus dados ficam guardados no
computador (pasta de dados da aplicação, no perfil do utilizador), não na pasta
do executável — para os levar para outro computador use Exportar/Importar
backup dentro da aplicação.

Requisitos:
- Windows 10/11: precisa do WebView2 Runtime (normalmente já vem com o Windows;
  se não abrir, instale o "WebView2 Runtime" da Microsoft uma única vez).
- macOS: o sistema pode avisar que o programa é de programador não identificado
  (app sem assinatura Apple). Abra com botão direito > Abrir, ou em
  Definições > Privacidade e Segurança > "Abrir mesmo assim".
- Windows SmartScreen pode mostrar aviso semelhante (executável sem assinatura):
  "Mais informações" > "Executar mesmo assim".

Limitações honestas:
- A sincronização online e o Livro Web só funcionam se configurar um servidor
  próprio (Configurações > Servidor). Sem rede ou sem servidor, tudo o resto
  continua a funcionar.
- Não é um "ficheiro único HTML": para esse fallback limitado (sem sync/PWA) use
  o build IIFE gerado por `npm run build:single-file` em desktop/.
