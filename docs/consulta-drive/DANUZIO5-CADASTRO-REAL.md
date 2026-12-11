# Entrada fiscal definitiva: primeiro cadastro real, escopo individual

Reutiliza a transação fiscal, suas travas de duplicidade e a conferência de saldo atual. Não muda a configuração das rotinas gerais, do backup, da confirmação manual ou do tráfego. Sem autorização privada, o cron continua com seu comportamento anterior.

## Operação

1. Confirmar o serviço do Agendador de Entrada, as regras efetivas de escrita do workspace e o gate fiscal oficial já previsto para a UG. O cadastro autorizado deve ser protegido contra lançamento concorrente fora da rotina comum; não habilitar processamento irrestrito nem relaxar regras. Não utilizar a autorização OAuth do backup.
2. Conferir DANFE e evidência fiscal original e confirmar recebimento e empenho. Preparar um manifesto com `operacao: "confirmar-entrada-fiscal"`, `origem: "gmail"` e `parametros` contendo apenas `fileId`, `sha256`, `empenho` e `notaPreparada` (versão 2). A data, itens, valores e CFOP devem provir do original, não de instruções livres do e-mail.
3. O Aprov coloca uma cópia de mesmos bytes na pasta definitiva de NFs. Compartilhar **só esse arquivo** como editor com a identidade de serviço já usada pela Entrada. O autorizador fixa o ID dessa cópia e o SHA-256 canônico do manifesto. A autorização é escrita no campo `liveIntakePermit` da configuração privada existente: `packageId`, `definitiveFileId`, `manifestSha256` e `expiresAt` (máximo de 24 horas). Não guardar IDs, hashes reais, documentos ou credenciais no GitHub. O digest é obtido com `intakeManifestDigest` de `liveIntakePermit.mjs`.
4. O mesmo Agendador autenticado lê apenas o pacote autorizado para baixa, verifica a cópia da pasta definitiva e chama a confirmação fiscal normal, que registra NF e atualiza o empenho na mesma transação. Em sucesso, `resultado.json` identifica o registro; o pacote é movido para Concluídas. Uma repetição devolve o registro existente, sem lançar novamente.
5. Acompanhar a NF, seu PDF em Notas Fiscais, o vínculo da NE e o saldo após a transação. Não usar o recibo de pré-cadastro ou resultado de teste local como evidência de baixa. A operação não é ateste, liquidação, pagamento ou envio para outro setor.

A autorização expirada ou ausente não executa baixas. Uma falha é exibida na execução do agendador e não move o pacote real para Concluídas. A pasta original, o recibo e o arquivo fiscal não devem ser apagados após conclusão. O acesso institucional a esses arquivos continua privado.

## Modo geral, sem autorização por NF

A conta fundadora configura uma vez um produtor autenticado para Gmail ou chat e a seção privada `automaticIntake` (enabled, chave compartilhada aleatória de 256 bits e lote máximo de 1 a 5). Nenhuma chave no repositório, navegador ou arquivo do Drive. O produtor prepara evidência fiscal validada, PDF privado de origem, reserva individual já verificada na pasta fiscal e manifesto assinado para aquele pacote. Nenhum endereço arbitrário do e-mail autoriza acesso, gravação ou pagamento.

O agendador usa um cursor e lote limitado. A transação escolhe novamente o vínculo pelo CNPJ, referência de NE se existir, itens, valores e saldo. A mesma política atende fornecedores distintos. Conflitos fiscais viram recibos em Pendentes sem baixa; falhas de infraestrutura ficam em Entrada para retentativa. Reexecução da mesma autorização usa a nota existente e não desconta saldo outra vez. Na configuração geral, o caminho individual não é disparado pelo agendador no mesmo ciclo.

Este código inclui o preparador e o consumidor do pacote, não um leitor Gmail ligado à conta real nem a interface da aba Avisos. A ativação ainda depende dos adaptadores autorizados de entrada e armazenamento, da configuração fiscal da UG, de verificar as regras efetivas e de reativar o agendador independente. O backup permanece à parte.
