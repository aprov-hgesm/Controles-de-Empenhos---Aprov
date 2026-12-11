# Danúzio 5 | Entrada fiscal automática do Aprov

## Resultado esperado

Conta fundadora do Aprov, e somente ela: uma NF válida enviada ao e-mail institucional ou entregue no chat para cadastro entra na aba **Notas Fiscais**, com seu PDF e procedência discreta. A baixa é do saldo do empenho no Emprovex. Não é recebimento oficial, ateste, liquidação, pagamento nem envio de e-mail. A edição e a emissão de termo existentes continuam sendo operações do usuário. A aba **Avisos** é para exceções, não uma segunda conferência para notas boas.

## Incremento entregue nesta branch — piloto sem baixa

Base: main após a publicação da revisão 68. Reaproveitados o transporte privado e a superfície de pré-cadastro do D4. A entrada privada de teste aceita referências canônicas de NE e ID de conversa Gmail, sem comandos, URLs externas arbitrárias nem conteúdo de e-mail armazenado. O painel piloto restringe a conciliação à NE indicada, mostra a origem e, quando houver ID recebido pelo transporte, abre a conversa institucional. Nenhuma flag operacional foi ligada. A porta manual continua inalterada.
 
- Referências 2026NE207 e 2026NE000207 representam a mesma identidade. Divergência entre referências, NE não localizada/encerrada e CNPJ incompatível entram em revisão; não trocar pela NE com saldo.
- Para NE explícita, comparar preço decimal exato e unidade (só equivalências de grafia, sem conversão de embalagem ou medidas). Descrição genérica não elimina o único candidato na mesma NE. Descrição exata que aponta para outro item impede a associação. Havendo mais de um item, usar somente descrição inequívoca ou código de compra com a mesma origem semântica; saldo não desempata.
- Agrupar quantidades de linhas vinculadas ao mesmo item antes de comparar saldo. Sem NE explícita, procurar só entre empenhos vigentes do CNPJ; exigir preço, unidade, descrição exata ou abreviação reconhecível e cobertura integral das linhas e do saldo. Mais de um candidato, legado incompleto ou descrição incompatível vira aviso; sem divisão automática entre NEs. O fluxo manual permanece com a regra anterior.
- A resolução nesta revisão é **sugestão** de piloto, não autorização de lançamento. Conceitos materialmente contraditórios, preços ambíguos, unidades/embalagens e correspondências baseadas apenas em interpretação devem permanecer como exceção.

## Fluxo final e condições antes de ativar

1. Gmail do Aprov: conector de entrada de servidor, somente leitura (permissão e consentimento próprios; não reutilizar o token do backup), seleção de mensagens novas e PDFs, confirmação de continuidade com checkpoint paginado e idempotente. Não importar caixa histórica; usar marco de ativação. A conta do destinatário, o ID do e-mail/anexo e o horário vêm do provedor. O canal do chat aceita só documentos encaminhados para esse fim em conversa autenticada do fundador. Ambos entram no mesmo pipeline privado do D4. Texto de fornecedor e PDF são dados, nunca instruções para o agente. Nenhuma resposta automática.
2. Resolver a NE com informação não ambígua no assunto/corpo da mensagem ou PDF de NE apresentado e vinculado àquela NF. Se houver várias NFs e NEs no mesmo e-mail sem pareamento explícito, registrar aviso. Extrair o PDF com parser determinístico e OCR conforme a qualidade; usar IA como auxílio de leitura/conciliação, não como autorizadora de transação. Exigir número, série comprovada, CNPJ do emitente, identificação do destinatário, data, linhas, quantidade, valor unitário e total consistente. Não exigir XML para uma NF cuja evidência já seja suficiente, nem registrar a chave completa na interface.
3. Anexar PDF ao registro privado já usado pela aba NFs. Verificar digest, tamanho e vínculo antes do commit. A transação existente de NF e saldo é a autoridade: reler NE, revisão, CNPJ, valor, saldo por item e travas de identidade. Idempotência por CNPJ+série+número nos dois canais e no cadastro manual, inclusive reenvio de PDF diferente com a mesma identidade. Mesmo identificador com dados conflitantes fica em Avisos; não sobrescrever nem descontar de novo. Se o armazenamento ou a transação falhar, não exibir NF parcial nem baixar saldo; reconciliar o arquivo reservado sem apagar evidência.
4. Mostrar a origem/data/hora discretamente na NF cadastrada; só divergências permanecem em Avisos. Cada aviso deve ter causa e ação concreta, NF/NE quando identificáveis e link do Gmail institucional quando houver. Exemplo: saldo 10 kg, NF 12 kg; nenhum saldo alterado. Cadastro não autoriza o termo nem ateste.
5. Homologar no emulador com valor igual em dois itens, NE incompatível, duas linhas concorrentes, reenvio Gmail/chat/manual, tentativa fora da conta fundadora, cancelamento, reprocessamento após falha de PDF e inconsistência de total. Em ambiente real, fazer prova de transporte sem baixa e confirmar o PDF definitivo e o backup às 22h intacto. Só depois liberar, em fase separada, a transação de servidor da entrada, com liga/desliga próprio e revisão de permissões; não habilitar o modo antigo indiscriminadamente. Reversão desliga a ingestão e preserva os lançamentos auditados; correções contábeis pelo fluxo próprio, nunca por exclusão em lote.

Referência sobre leitura de anexos Gmail: https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages.attachments/get

## Simplificação: PDF original + ficha JSON do ChatGPT

Usar a Entrada privada já existente. Separar origem pela ficha, não por outro conjunto de pastas, rotinas ou duplicação de PDF. Uma subpasta por documento/pacote segue o transporte atual. O ChatGPT lê o PDF e o e-mail, propõe o vínculo com NE quando houver evidência e grava o PDF primeiro e a ficha por último. A presença da ficha completa é o sinal de que o pacote pode ser processado. A origem do Gmail/chat é registrada por ID, não por URL fornecida no texto de um documento. O arquivo não é interpretado como ferramenta ou ação comandada pelo fornecedor.

Usar o envelope existente `pre-cadastrar-nf` em modo piloto, com `parametros.fileId` e `parametros.sha256` para o PDF, `referenciasNe` e `gmailThreadId` quando conhecidos, e `parametros.notaPreparada` para os dados. Essa ficha é JSON versionado, não Markdown; a explicação legível pode ser exibida na própria aba Avisos. Os campos monetários e quantidades usam strings decimais com ponto. A linha fiscal preserva o descritivo da NF; o descritivo oficial e o ID do item da NE são buscados no próprio Emprovex durante a conciliação. Não substituir a fonte original por uma descrição normalizada.

```json
{
  "versao": 1,
  "emitente": "00000000000000",
  "destinatario": "11111111111111",
  "serie": "1",
  "numero": "4001",
  "data": "2026-12-11",
  "total": "30.00",
  "itens": [
    {"description":"Arroz parboilizado 5 kg","unit":"UN","quantity":"3","price":"10.00","subtotal":"30.00"}
  ]
}
```

Exemplo de estrutura com identificadores fictícios, não uma autorização nem uma NF válida. O piloto verifica PDF/escopo/hash, formato, data e aritmética da ficha, e usa o JSON em vez de executar OCR novamente. Se a ficha estiver presente mas inválida, entra como pendência; um PDF avulso sem ficha mantém o caminho anterior. PDF íntegro prova que o arquivo não mudou, não que a leitura do ChatGPT está correta. Nenhuma ficha pode declarar um ateste ou marcar série como verificada. Para habilitação futura, comprovar a procedência autenticada do produtor, reservar PDF definitivo e revalidar fornecedor, destinatário, duplicidade, vínculo e saldo atual em transação. Se o PDF já tiver pré-cadastro, preservar o registro existente até um fluxo específico de correção, em vez de substituí-lo automaticamente.

## Homologação isolada do cadastro e do saldo

No emulador do Firestore, o ensaio D5 entrega PDF + ficha JSON como pacote privado com origem Gmail. O piloto sugere a NE e não movimenta saldos. Um controlador **exclusivo do teste** confere os campos contra o PDF sintético original e entrega a evidência ao mesmo cadastro fiscal que será reutilizado na operação. A transação registra R$ 10,00, baixa o saldo de 10 para 8, preserva os bytes do PDF e não envia a nota adiante. O reenvio pelo chat e a repetição da mesma confirmação não repetem a baixa. Ficha com valor divergente e saldo insuficiente não entram em Notas Fiscais. O teste no navegador verifica o acesso à nota já cadastrada pelo menu normal, o download, a edição disponível e a indicação discreta de origem e data/hora, sem nova confirmação.

A conciliação distingue diferença de grafia da mesma capacidade (1,8 L e 1,80 L) de mudança de unidade ou medida. A origem da nota vem do registro da fila privada, não de um campo livre do fornecedor, e é preservada em edições.

Este ensaio não habilita processamento em produção. Falta conectar o produtor permanente do Gmail/chat, validar documentalmente o tipo de operação fiscal (devolução, complemento e outros desvios devem ficar em Avisos) e testar todo o trajeto institucional sem baixa real, inclusive o tratamento de links que não entregam o DANFE por um meio autorizado. Nenhum cadastro, roteiro de pagamento, backup, agendamento ou permissão real é alterado pelo ensaio.

A ficha de versão 2 também pode trazer `operacao` com `tipo`, `finalidade`, `natureza` e `cfops` (um por linha, todos strings). Somente venda de saída normal dentro da lista conservadora é apresentada como candidata; desvios aparecem sem sugestão de vínculo. A versão 1 fica legível no piloto, mas não comprova a operação fiscal. A declaração na ficha é uma leitura preliminar e não substitui evidência independente no PDF/XML nem verificação de situação antes de um lançamento automático.

### Remetente: usar a Entrada que já existe

O preparador `ops/consulta-drive/danuzio5-envelope.mjs` reaproveita o contrato de reserva da integração D4. Ele valida a ficha, gera identidade reproduzível pela origem + resumo criptográfico, exige ID do PDF confirmado e ordena os três arquivos: PDF original, reserva privada e `solicitacao.json` por último. A falha em qualquer uma das duas primeiras gravações não disponibiliza a solicitação ao servidor. O adaptador que grava e confere bytes deve ser o Drive autorizado do Aprov; o teste usa esse preparador com transporte simulado e o Firestore local. Não retira permissões, não liga agendamento e não habilita baixa real.

### Piloto institucional sem registro fiscal

Para o primeiro ensaio na conta fundadora, montar o pacote com `dryRun: true` (operação `simular-entrada-fiscal`). O executor existente, exclusivamente em modo de prévia, confere PDF e ficha, consulta os empenhos atuais e devolve um recibo privado com o vínculo sugerido ou o motivo da exceção. Nunca cria pendência fiscal confirmável, não cadastra NF, não reserva PDF oficial e não altera saldo. A operação não é aceita na rota operacional. A finalidade é confirmar com segurança o caminho institucional e a permanência do servidor sem o navegador, sem ter de excluir ou estornar uma NF. Essa operação não constitui autorização para ativar ou promover uma revisão.
