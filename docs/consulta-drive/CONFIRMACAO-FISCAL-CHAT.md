# PRISMA — Confirmar uma nota fiscal pelo chat

## Decisão de 08/12/2026

O fundador pode optar por conferir e confirmar aqui no chat cada NF que enviar, em vez de repetir a conferência na tela do EMPROVEX. Não significa registrar sem aprovação: nenhum envio de arquivo, comentário no Drive, texto lido do DANFE, e-mail ou mensagem genérica autoriza uma baixa.

Base desta branch: PR #584, Danúzio 4. Preservar o pré-cadastro e a conferência no EMPROVEX como caminho alternativo. Não ampliar o lançamento direto a arquivos achados no Gmail ou no Drive nessa primeira entrega. Sem nova fila fiscal, sem coleções paralelas de notas, sem alteração de IAM, Rules, produção ou backup nesta etapa.

## Fluxo esperado

1. Anexo recebido no chat entra pelo mesmo pré-cadastro do Danúzio 4, com o PDF original privado. O servidor produz uma prévia persistida com emitente, série, número, data, total, empenho sugerido e, por linha, item oficial, unidade, quantidade, preço e saldo. Mostrar divergências no chat; nenhuma conversão implícita entre kg e unidades.
2. Apresentar uma ação inequívoca para a NF específica, por exemplo “Confirmar cadastro da NF 20.020”. Vincular a aprovação do fundador a essa prévia, à sua identidade institucional verificada, ao workspace/UG e à operação fiscal. Se a plataforma não oferecer uma forma verificável de vincular o usuário do chat ao fundador, manter somente pré-cadastro até existir esse canal; não substituir por arquivo do Drive, endereço declarado, nome do usuário ou uma confirmação escrita por quem grava a pasta.
3. No servidor, verificar autorização, validade curta e uso único da aprovação. Comparar o estado atual com a prévia aprovada, incluindo o hash do PDF, identidade fiscal, revisões da fila e do empenho e o resumo criptográfico calculado no servidor do vínculo dos itens, unidades, quantidades e preços. Mudança exige nova prévia e confirmação. Caso haja unidade divergente, exigir cadastro de unidade/ajuste verificável; não aceitar um simples “confirmo” como conversão.
4. Reutilizar a confirmação oficial de `fiscalPanel.ts` / `confirmDraft` e a transação de `confirmFiscalReceipt`, secionando a orquestração da UI somente se necessário. Autorização e revisão precisam ser verificadas no caminho de gravação; o comparador isolado não basta. Preservar trava compartilhada com o cadastro manual, revalidação de saldo, arquivo definitivo e atomicidade. Em reexecução, devolver o resultado já ocorrido, sem nova baixa. Não habilitar funcionalidade fiscal operacional antes dos critérios de aceite.
5. Só informar “cadastrada” ao chat com recibo definitivo da rotina oficial: NF, empenho, valor, status e acesso ao PDF privado. Se o transporte estiver parado ou o estado for incerto, informar pendência sem repetir a operação às cegas.

## Aceite

Provar em emulador e homologação: envio pelo chat, prévia correta, aceite exclusivo do fundador, operação oficial única, PDF definitivo e retorno ao chat sem abrir a interface para conferir. Cobrir documento/saldo/revisão alterados, divergência kg/un, confirmação de outra UG, autorização expirada/reutilizada, repetição concorrente com cadastro manual, erro de armazenamento e retorno incerto. Usar dados fictícios nos testes, sem tokens nem documentos fiscais reais no repositório. Manter recurso desligado até homologar o transporte autenticado e o processamento do Danúzio 4.

## Estado inicial

A primeira entrega é o contrato do fluxo e o comparador de prévias com testes unitários. Ainda não há transporte de aprovações ligado, confirmação pelo chat em produção nem lançamento fiscal habilitado por esta mudança.
