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
