# Calendário de Eventos R1 — memorial de entrega

## Escopo e isolamento
Base main: 632d517b73a2fa9bfd7de6bd6ce59a242fb7ac79. Branch: feat/calendario-eventos-r1.
Módulo independente no shell operacional, restrito ao workspace hgesm-aprov, UG 160416, conta fundadora autorizada. O perfil visual de administração e o operacional compartilham a mesma identidade Firebase existente; não foi criada uma nova função de segurança baseada no modo visual.
Coleção calendarEvents, com histórico imutável de revisões e escrita atômica. Nenhuma escrita em estoque, empenhos, NFs, avisos fiscais ou captura fiscal. Nenhuma comunicação a fornecedores.
A semana começa na segunda-feira. No celular, lista inicial. Fornecedores existentes são sugeridos pelo cadastro somente ao editar pedidos. Recebido e Conferido são fases distintas para explicitar a prontidão. Limite inicial de 60 providências por evento.

## Operação
Abrir Calendário de Eventos pelo menu; Novo evento ou dia escolhido; informar título e data; expandir seções conforme necessidade. A agenda sem horário mantém o dia civil e a prontidão às 08h em America/Sao_Paulo. Prazos de solicitação, entrega e tarefas aparecem independentemente da data do evento. Remarcação preserva compromissos e sinaliza revisão. Duplicação não carrega confirmações, conclusões ou compromissos de entrega. Encerramento com pendências pede confirmação sem concluir tarefas. Histórico registra versões.

## Evidências e limites
- Testes de domínio: 6/6 aprovados em ambiente local isolado, arquivos com hashes Git idênticos à branch; compilação TypeScript estrita do domínio aprovada.
- Cinco casos fornecidos pelo responsável exercitados em memória local, sem gravar dados ou incluir nomes/foto no repositório público.
- Testes de regras multi-tenant e navegador desktop/mobile adicionados ao CI existente. Não executados neste ambiente: sem resolução DNS para clone e sem checkout integral/dependências. Aguardar evidência do CI antes de considerar homologado.
- Regras do Firestore restringem acesso e exigem revisão/histórico atômicos; a validação detalhada dos prazos e elementos da lista de providências é feita no domínio cliente. Não é uma garantia contra escrita direta malformada por uma identidade já autorizada. Endurecer e verificar esse contrato no servidor antes da publicação.
- Pendentes: build/typecheck integral, execução e revisão dos testes Firebase Emulator e Playwright; verificar regressões e acesso em homologação. Nenhum merge ou publicação autorizado nesta missão.

## Reprodução em checkout isolado
npm ci
node --experimental-strip-types --test scripts/calendario-eventos.test.mjs
npm run test:security:multitenant
npm run test:e2e:browser -- tests/e2e/calendario-eventos.spec.mjs

Usar exclusivamente o ambiente de emuladores conforme o harness e workflow existentes. Nunca importar os eventos reais em produção automaticamente.

## Adendo de homologação — 13/12/2026

A revisão 388917ce9e43afcd78940f7762396b13117773f7 passou no Browser E2E (5/5) e Application CI (179/179 cenários de segurança). A revisão 8933f303f636494c7b5e2276c8bf95fdf3ec8424 introduziu a API de gravação autenticada e bloqueou qualquer escrita SDK no calendário; passou nos 179 cenários de segurança, nos POSTs adulterados (422), na rejeição HTTP de contas externas e nas auditorias visuais, mas falhou no cadastro mobile por interceptação do botão pela navegação inferior, e no guard de auditoria imutável por incluir o bloco calendário no intervalo textual analisado.

Correções: 041ae5feb965ac8f87155fcafca1a7a70b937649 usa dialog.showModal() na top layer, portal para document.body, rolagem interna e bloqueio da rolagem de fundo. 6b4bc701f2e5ad64c03df1d1e89b52f486b5a65f reposiciona o bloco de rules sem alterar nenhuma condição de autorização ou o guard histórico. df7523cbfe086990627d9ac873beb52f807b28ac acrescenta teste de top layer e hit-test real do botão mobile, sem force. O novo CI deve passar integralmente antes de merge ou produção. A evidência da execução anterior permanece nos runs 49133155718 e 49133155771; não representa aprovação da nova revisão.
