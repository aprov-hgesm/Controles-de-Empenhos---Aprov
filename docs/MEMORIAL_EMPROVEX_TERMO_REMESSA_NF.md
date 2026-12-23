# EMPROVEX — cartão único do Termo de Recebimento na NF (v0.8)
Solicitação do fundador, 23/12/2026 14h41. Complementa MEMORIAL_EMPROVEX_ASSINATURA_RECEBIMENTOS.md, mantendo o teste exclusivo da conta fundadora; não habilita comissão institucional, não altera NFs/saldos/tramitação efetiva/SPED.

## Fluxo
- Sem remessa ativa: via tradicional, gerar termo quando não emitido, visualizar e baixar quando existente, imprimir/gerar novamente em Mais ações. Manter numeração histórica e o comportamento existente fora da conta fundadora.
- Com remessa: somente um cartão, mostrando assinaturas registradas/quantidade, eventual ressalva ou devolução, último registro (horário Brasília), declarações Gov.br recebidas e se o PDF está atualizado. Atualização automática da consulta na aba ativa e ao retornar o foco; ao abrir/baixar, o servidor verifica o vínculo, a revisão de assinatura atual e atualiza somente o documento da NF se necessário, sem exigir botão extra. Não retornar arquivo obsoleto após nova assinatura ou revogação durante a operação.
- Homologação explícita, nunca apta a liquidação/SPED. Arquivos e saldos reais preservados. Institucional somente após aceite/autorização e implementação/validação do documento oficial; assinaturas completas não são sinônimo de confirmação Gov.br, liquidação ou pagamento.

## Prevenção de regressões
- Emissão tradicional mantém número, mas pode alterar data e selecionar outra comissão; o termo regenerado não corresponde ao PDF selado. Por isso, consultar o vínculo ativo novamente antes de gerar/regerar, inclusive pelo consolidado antigo. Enquanto ativo, não oferecer emissão/edição/exclusão pela tela de acompanhamento; encerrar/superseder remessa antes de editar.
- Novas remessas vinculam campos fiscais, data/número de TR, descrições e valores do empenho e referências de PDFs a fingerprint imutável; se divergirem, bloquear a exportação atual, preservar história e pedir nova remessa. Movimentação administrativa, recebimento de outras NFs e saldos não são motivo para invalidação. Remessas antigas sem fingerprint continuam cópias de teste, não documentos oficiais.
- O arquivo PDF inicial, assinaturas e declarações Gov.br arquivadas não são sobrescritos; as revisões derivadas são identificadas pelo conjunto de assinaturas. O card não gera TR tradicional de modo implícito quando há remessa.
