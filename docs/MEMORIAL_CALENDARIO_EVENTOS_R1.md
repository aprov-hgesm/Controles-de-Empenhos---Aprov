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

## Adendo PRISMA — leitura e escrita exclusivamente servidor

Decisão do fundador: preferir o código ao banco para regras de negócio e evitar consumo dispensável, preservando a segurança. Substituídos o onSnapshot da coleção inteira, a consulta SDK de histórico e a consulta SDK de fornecedores por GET autenticado no mesmo endpoint IAM de gravação. A validação de conta, UG e entitlement permanece no servidor em cada operação remota, sem cache de autorização compartilhado. O navegador não importa firebase/firestore neste módulo. As rules ficam byte a byte iguais à main de base; acesso SDK ao novo namespace deve ser negado implicitamente, inclusive ao fundador. Não publicar novas rules por esta entrega.

- Janela inicial de 42 dias, alinhada à visualização mensal. Intervalos já consultados não são relidos durante a permanência na aba; navegação entre semana/mês/lista, filtros e cálculo de prazos são locais. Consulta inicial adicional de eventos abertos independentemente da data para preservar atrasos e próximos eventos. As duas consultas podem ler um mesmo evento; a resposta deduplica os IDs. Nenhum índice composto novo é exigido pelo desenho (consultas separadas em campos únicos). Cada consulta de eventos/histórico tem limite explícito de 500 registros; fornecedores, 1000. Excesso falha visivelmente em vez de retornar agenda truncada silenciosamente. Não confundir esse limite com capacidade total do banco.
- Gravação retorna o registro canônico e sua revisão, atualizando a memória sem recarregar a agenda. Histórico consultado só ao abrir e reutilizado por revisão; nomes de fornecedores só ao editar pedido, uma vez por cache. Cache em memória vinculado à montagem da aba/UID, não persistido no navegador nem compartilhado entre contas. Botão Atualizar agenda limpa o cache e consulta novamente; alterações de outras sessões não são instantâneas, e concorrência de escrita continua bloqueada por revisão. Relógio de prontidão recalculado localmente por minuto.
- A API continua lendo documentos de autorização e os dados solicitados; a persistência mantém escrita atômica evento/histórico. Não se promete custo zero nem redução percentual sem medição. O novo E2E mede chamadas GET do calendário (não faturamento): filtros, alternância de visão, retorno a janela em cache, histórico repetido, pós-gravação e atualização explícita. Emulador cobre deny implícito; API cobre leitura fora do período, preservação de pendências antigas/futuras e nega acesso anônimo/externo. Todos os checks da nova revisão devem ser conferidos, sem reaproveitar a certificação anterior como prova desta versão.

## R2 — experiência mensal e simplificação de navegação

Solicitação do fundador após publicação R1: remover a aba Integração ChatGPT da navegação operacional, manter os serviços úteis e elevar a apresentação do Calendário de Eventos. Mudança isolada no PR R2. A rota administrativa /admin/consulta-drive continua disponível sob as autorizações originais; nenhum endpoint Danúzio, fila, backup, Drive/Gmail, Scheduler, banco, Firestore Rules ou IAM foi alterado. Eleonor continua nas demais contas; o fundador não ganha novo item. Links antigos da aba retirada retornam ao Painel.

O calendário inicia no mês em desktop e na lista mensal com calendário compacto no celular. Resumo mensal, grade de datas, seleção do dia, lista completa do período, filtros de situação/responsável/pendências/atraso, próximos eventos e providências gerais. O diálogo preserva as operações anteriores e apresenta resumo de leitura, prontidão, local, público, coordenação, progresso, providências com prazos, entregas, fornecedor e observações, com atalho para edição. Nenhuma nova consulta remota para selecionar um dia ou abrir detalhes; APIs e domínio R1 permanecem inalterados. Testes adicionais em Chromium usam somente fixtures sintéticas em emulador; verificam também ausência da aba fundadora, acesso por link legado, 1440/390/320 px e cache, com capturas de tela do teste. Sem alegação de revisão visual humana ou publicação até confirmação efetiva do CI e Cloud Run.

## R3 — Guia do Evento (PDF operacional)

Solicitação de 14/12/2026: disponibilizar impressão para a equipe que prepara e coordena o evento. No detalhe do registro salvo, o botão Imprimir Guia do Evento baixa PDF A4 (imprimir pelo visualizador de PDF, inclusive no celular). Geração local, jsPDF já existente carregado sob demanda, sem dependência nova, acesso remoto, listeners, armazenamento ou gravação adicionais. Utiliza apenas a versão persistida já em memória e o horário de Brasília no instante da emissão. Não imprime rascunhos não salvos. A emissão registra data/hora, revisão e páginas; a folha não atualiza o sistema. Cabeçalho institucional, campos de identificação e prontidão, indicadores de progresso, até cinco próximas ações, todas as providências separadas por categoria e com prazos/responsáveis/status/quantidades/origem/fornecedor/NE/entrega, observações integrais e checklist manual. Atraso, revisão de prazo e encerramento aparecem explicitamente. Ordem por prazo dentro de cada categoria e paginação dinâmica para até 60 providências. Preservados domínio, APIs, regras Firestore e infraestrutura. Testes de PDF real, conteúdo, A4, volume máximo, download desktop/mobile, isolamento e ausência de requisições do calendário ao emitir; a publicação só pode ser declarada após confirmação de tráfego e health.
