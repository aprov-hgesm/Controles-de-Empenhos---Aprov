# Correção de criação de remessas institucionais — 29/12/2026

## Incidente
O operador editou a designação da comissão e cadastrou as contas Google reais, depois tentou criar remessas. A interface exibiu “Operação indisponível”. O backup privado, produzido após as tentativas, confirmou uma remessa institucional de 32 NFs gravada às 9h40, com a designação atual, sem links ou assinaturas. A pasta de cópias privadas registrou dezenas de arquivos entre 9h38 e 9h41. Isso demonstra conclusão tardia e divergência entre tela e servidor; o código síncrono passa pelo Firebase Hosting, cujo limite de solicitação é 60 segundos. Sem acesso aos logs HTTP individuais, o 504 é a hipótese fortemente sustentada, não um código de erro confirmado do incidente.

## Correção
- A criação institucional é dividida em plano, preparação de uma NF por solicitação e finalização transacional. Não há limite funcional fixo de 20, 32 ou 50 NFs; mantém-se o limite técnico dos documentos e da transação.
- A preparação temporária é privada ao servidor e identificada por um ID estável da operação. O navegador mantém o ID na sessão para retomada após falha de rede; nenhum e-mail ou PDF é armazenado no navegador como estado da preparação.
- Cada documento conserva as verificações canônicas de NF, NE, anexos, escopo, ACL e hash; o plano guarda versões das fontes. Uma única transação final confere composição, registros, contador e reservas antes de gravar a remessa. Sem links, o status fiscal permanece inalterado.
- O cancelamento de remessa oficial sem emissão de links nem assinatura libera apenas suas reservas; registros fiscais, numeração de termos, empenhos e versões assinadas não são apagados. O histórico da remessa cancelada permanece. A limpeza das cópias privadas não assinadas é separada, em passos de até dois termos, com identificação criptográfica dos arquivos e movimentação reversível à lixeira. Não se descartam arquivos fiscais originais nem arquivos de outras remessas.
- Cópias eventualmente órfãs de tentativas antigas devem ser conferidas por referência e janela temporal antes de limpeza. Não apagar em massa arquivos da pasta de assinatura.

## Validação
Testes de preparação fracionada (1, 12, 32, 50), resposta perdida durante a preparação e após o commit, progresso inválido, cancelamento restrito e limpeza segura; regressões do módulo e typecheck. A execução com contas reais depende da publicação e da primeira remessa oficial de ponta a ponta.
