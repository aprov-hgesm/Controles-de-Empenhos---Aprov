# DANÚZIO 4 — integração ChatGPT–EMPROVEX
## 06/12/2026 — integração seletiva inicial (NO-GO operacional)
Base main verificada: adab84565719f65399a0af9a1c802f22ba5c9c38. Branch feat/danuzio4-entrada-consulta, criada diretamente da base, sem merge de PRs antigos. Memorial fonte: f5bed59868559f1bd8f8c51f9bf7d52bd2daf4ba. PRs #573 (6b0494e64dee37b23a2c37be8d088b6835c418be), #574 (766072b3a320ae14621b6df902c15baf4ccdc44f), #575 (f5bed59868559f1bd8f8c51f9bf7d52bd2daf4ba) permanecem abertos. Merge #578 e #579 confirmados; promoção 47718334502 job principal success, revisão em manifesto emprovex-cloudrun-candidate-g8d0029483e84-63. Primeira execução das 22h não observada por este worker.
Checkout local indisponível (git ls-remote: Could not resolve host github.com). Alternativa: árvore Git remota isolada, blobs verificados contra main e ancestral 1184aca28be297834faa1262eba9519e378f4cc7, commit de pai único e atualização protegida pelo SHA esperado. CI faz checkout isolado. Nenhum AGENTS.md ou PRISMA.md encontrado na árvore; diretriz do memorial aplicada.
### Delta
Transporte seletivo do núcleo fiscal, fila W05, recuperação PDF e processador #575, com testes pertinentes, sem publicador alternativo, sem modificar backup, consentimento offline, rotina das 22h ou código de envio. A prévia de cronograma preexistente é mantida para regressão sintética, sem entrega/envio D4.8. A correção creditPdf já é idêntica à main. Rules propostas do #573 copiadas somente para firestore.danuzio4-emulator.rules e configuração exclusiva de emulador; firestore.rules original intacto; nenhuma alteração de Rules produtivas autorizada. Não declarar aprovação antes dos jobs.
### Critérios e bloqueios
- D4.1: branch e inventário Git verificados; integração inicial de blobs; CI ainda não observado.
- D4.2: inventário institucional e ACL por leitura, criação/configuração privada somente após autorização; drive.file não garante leitura externa.
- D4.3: prova ChatGPT/Gmail/Drive real não feita; transporte simulado não substitui prova; upload conector aceita referência de arquivo, não caminho local ou base64.
- D4.4: processador e reconciliação de emulador reutilizados; runtime operacional, OIDC, lease/paginação, scheduler independente pausado e autenticação externa pendentes.
- D4.5: núcleo fiscal em teste; parser/limite de 500000 bytes, correção assistida, storage real, gates e transação compartilhada ainda exigem validação; nunca confirmar automaticamente.
- D4.6: recuperação NE/NF em homologação; não há prova original no chat.
- D4.7: NO-GO: nenhuma autorização Google, infraestrutura, produção, piloto real, baixa ou ativação. Rollback futuro por flag/revisão e pausa apenas da Entrada; preservar backup 22h. D4.8 e vigilância 07h fora do escopo.
Fonte: https://github.com/aprov-hgesm/Controles-de-Empenhos---Aprov/blob/f5bed59868559f1bd8f8c51f9bf7d52bd2daf4ba/docs/MEMORIAL_PRISMA_CONSULTA_DRIVE.md

### Complemento D4.3 — correção assistida
Implementado editor de campos e itens com confirmação explícita de conferência do PDF original, motivo, revisão CAS, registro do autor e preservação dos dados extraídos e digest do arquivo. A correção não grava NF, não baixa saldo e não habilita produção. Conflitos de identidade continuam em revisão. Testes de autorização/concorrência acrescentados; CI do novo commit deve ser consultado antes do aceite.

### Evidências D4.1/D4.2 e incremento D4.4/D4.5
PR [#580](https://github.com/aprov-hgesm/Controles-de-Empenhos---Aprov/pull/580), rascunho. Integração inicial b033b9e72ba8cae0112513d313d538e4c354e4b3: [CI 47725978441](https://github.com/aprov-hgesm/Controles-de-Empenhos---Aprov/actions/runs/47725978441), cinco jobs aprovados (contracts, build, firestore, browser, fiscal-browser). Correção assistida e508c2c1527a8b44f89be056555a92185047fa37: [CI 47726591547](https://github.com/aprov-hgesm/Controles-de-Empenhos---Aprov/actions/runs/47726591547), contracts e firestore aprovados, outros em andamento no instante da leitura. Core Protection aprovado. Não confundir isso com homologação do commit posterior.
Inventário somente leitura na conta institucional: EMPROVEX, Backups, Notas Fiscais, Notas de Empenho e Consolidado de Dados localizados; permissões reportadas como exclusivamente proprietário (sem compartilhamento); Entrada/Pendentes/Concluídas não localizadas na busca. Nenhum ID institucional, conteúdo fiscal, segredo, autorização ou pasta foi alterado.
Processador: nova consulta corrente tipada consultar-empenho, com revisão, data da última alteração do registro e data observada, sem escrita financeira; retentativa para HTTP 408/429/5xx em leitura; paginação rejeita ciclos e busca incompleta; janela de 30 rotativa para lista estável (ainda não é cursor persistido); reconciliação verifica bytes do PDF definitivo antes de mover. Testes novos no emulador. Nenhum guard operacional removido.
### Pontos de autorização e trabalho remanescente
NO-GO. Conector Google pode ler metadados, criar pastas e receber referência de upload, porém não há comprovação de criação de manifesto JSON/binário pelo chat nem visibilidade via drive.file do runtime de arquivos de outro app. Não ampliar escopo. Próximo ponto: autorização explícita para piloto de transporte com documentos fictícios e criação apenas das pastas privadas faltantes; eventual novo consentimento separado pelo fundador via interface oficial. Não reutilizar segredo do backup. Adaptador de armazenamento operacional sem base64, autenticação de admissão, scheduler OIDC dedicado, cursor/reconciliação incremental, busca de NF por identidade/fornecedor/data e recuperação real ainda precisam ser implementados/homologados; a janela rotativa é somente mitigação de starvation estável. Não declarar D4.1–D4.7 concluídas.
Conferência administrativa somente leitura, sem disparar ou pausar rotina:
```bash
P=gen-lang-client-0982077967
R=southamerica-east1
gcloud scheduler jobs describe emprovex-backup-22h --project="$P" --location="$R" --format='yaml(state,schedule,timeZone,lastAttemptTime,scheduleTime,retryConfig)'
gcloud scheduler jobs list --project="$P" --location="$R" --filter='name:emprovex-entrada' --format='table(name,state,schedule,timeZone)'
```
Após validação e autorização própria: preparar job separado com cron */2, IAM mínimo e segredos exclusivos; confirmar PAUSED antes do piloto, não ativar até aceite; rollback restrito ao novo job/flags/revisão, sem tocar backup.

### Correção do CI
O job build de [47726939597](https://github.com/aprov-hgesm/Controles-de-Empenhos---Aprov/actions/runs/47726939597), commit 79c5eaccfbe09b183d96206e054312a8e3e2a146, falhou no TS18047 (row possivelmente nulo); contracts aprovado. Corrigida a guarda explícita de existência do registro antes do acesso ao updateTime, mantendo fail-closed e sem alterar testes. CI deve ser revalidado na nova ponta. npm ci também reportou 11 alertas de dependências (7 moderados, 2 altos, 2 críticos); versões não foram alteradas nesta missão, análise de impacto antes de produção.
