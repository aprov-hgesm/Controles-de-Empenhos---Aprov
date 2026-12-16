# Piloto de comissões — estado da implementação

Base: f3859643a36927644952fff394a71dbf6da1a29f (main).
Memorial vinculante: [versão integral de 16/12/2026](https://github.com/aprov-hgesm/Controles-de-Empenhos---Aprov/blob/0f0967d57c667d66452094d79ebdfaf398fec9f7/docs/MEMORIAL_EMPROVEX_ASSINATURA_RECEBIMENTOS.md).

**Estado: fundação técnica, não publicável como funcionalidade.** Não existe rota ou interface ativada. Não há assinatura de usuário, convite real, configuração de produção ou lote persistido. Não promover este PR isoladamente.

## Código inicial
- `lib/server/receipt-pilot/domain.mjs`: manifesto fechado com SHA-256 de originais e termos, snapshot de dados, versão, convite aleatório com hash/validade/revogação, desafio de cinco minutos, declaração e chave de idempotência por termo e pessoa.
- `lib/server/receipt-pilot/identity.ts`: reaproveita verificação JWT Firebase, verifica conta ativa/Google na API Identity Toolkit, separa identidade da fundadora e convidado.
- `scripts/receipt-pilot-domain.test.mjs`: testes unitários incluídos no gate de regressão existente.
- Nenhuma dependência ou caminho de dados operacional alterado. Os dois endereços de teste devem ser configurados exclusivamente no ambiente privado do servidor, conforme solicitação do fundador; não publicar endereços em código. A flag `EMPROVEX_RECEIPT_PILOT_ENABLED` é desativada por padrão. A política ainda requer verificação explícita dos valores na promoção.

## Bloqueadores de aceite (não implementados)
1. Autorização transacional da conta fundadora, workspace ativo/UG, isolamento das coleções e objetos privados; regras negando acesso direto dos clientes. Não adicionar convidados como contas operacionais. Reaproveitar comissões e dados de NFs; campo opcional de e-mail com revogação dos convites pendentes ao alterar.
2. Rotas e UI de lote e comissão, snapshots obtidos exclusivamente pelo servidor, consulta dos PDFs originais privados, rejeição de lote duplicado ativo e versão imutável. Interface de homologação claramente separada.
3. Implementar registro WebAuthn e autenticação com biblioteca mantida, validando origem/RP ID fixos, credencial, assinatura, desafio e user verification; guardar chave pública, não biometria. Vincular UID e identidade Google autenticada. Desafio único e transação com compare-and-set para consumir e gravar evidências por termo; a função de binding atual NÃO verifica WebAuthn.
4. Gerar vias dos termos com registro individual verificável, nunca alterar PDF fiscal original. Só marcar completo após todos os termos prontos; retomada idempotente. Fila de e-mail com status e reenvio para os endereços privados autorizados.
5. Relatórios por período, separação de resultados parciais/recusados/pendentes, armazenamento privado dos PDFs devolvidos sem regravação e verificação de correspondência e assinatura independente. SPED manual.
6. Verificações do repositório, produção restrita, lote sem efeitos fiscais, link individual. Só o fundador realiza a confirmação real. Testes negativos e prova de entrega/arquivo após confirmação; não convidar membros reais antes do aceite.

A etapa atual não substitui nenhum dos itens acima. O registro do Emprovex não é assinatura Gov.br/ICP-Brasil/PAdES pessoal. Nenhum teste unitário é homologação funcional.
