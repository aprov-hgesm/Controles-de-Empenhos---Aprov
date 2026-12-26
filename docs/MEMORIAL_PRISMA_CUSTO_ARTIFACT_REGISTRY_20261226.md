# PRISMA — Transporte de assets estáticos e custo de publicação (26/12/2026)

## Evidência
Relatório de faturamento fornecido pelo fundador: total líquido R$ 50,09; Artifact Registry R$ 42,15; SKU de saída para internet América do Sul → América do Sul R$ 28,98. Cloud Run R$ 2,12 líquido; Firestore R$ 0,44. O detalhamento aponta transferência, não comprova origem individual de todos os bytes. Logs das publicações de 24/12 (jobs 159667734327 e 159654849923) comprovam oito pulls históricos por build, para recuperar aproximadamente 60 MB de assets Next.js, e evidencia o desperdício.

## Regra daqui em diante
- Resolva a revisão com 100% do tráfego e obtenha seu digest exato do Artifact Registry. Não liste/descarregue todas as revisões anteriores.
- Restore de cache GitHub Actions por digest exato, sem prefixo de fallback: somente arquivos públicos `.next/static` e manifesto SHA-256. Valide o conteúdo completo, o limite de 350 MB, os arquivos históricos fixados e ausência de links especiais.
- Cache ausente/inválido: um único `docker pull` da imagem ativa (que já incorpora o conjunto anterior). Se não houver os assets críticos, interrompa a release, mantenha produção.
- Após validar a candidata de tráfego zero, extrair localmente os assets completos da candidata e armazenar o cache pela identidade do digest que foi enviado; não baixar a candidata. Falha de save de cache não impede a publicação; a próxima execução usa fallback limitado.
- Respeitar as verificações de segurança, o rollback e as condições atuais de promoção; nenhuma mudança de regras, banco, dados, escopo fundador, assinatura ou PDF. Não excluir imagens nem alterar IAM/faturamento durante esta correção. Definir retenção após inventário e confirmação específica, preservando imagens necessárias.

## Critérios de aceite
Cache hit = zero pulls; cache miss/corrompido = um pull; snapshot = zero pulls; fonte inválida ou assets históricos ausentes = bloqueio. Candidata deve passar as verificações atuais de saúde, arquivos legados, preflight e identidade. Conferir a promoção de 100% do tráfego e comparar o SKU em faturamento após a janela de processamento da cobrança. Economia esperada, não medida até o próximo relatório.
