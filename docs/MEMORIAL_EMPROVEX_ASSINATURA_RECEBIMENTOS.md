# Memorial de implementação — Assinatura dos recebimentos de gêneros no Emprovex

**HGeSM · Setor de Aprovisionamento | Versão 0.1 · 16/12/2026**  
**Situação:** fluxo acordado para implementação. Este memorial não representa funcionalidade publicada nem autorização para coletar biometria.

## 1. Decisão e objetivo

Permitir que cada membro da Comissão de Recebimento assine, em uma única ação diária no Emprovex, todos os termos de um lote que lhe foi atribuído. Cada PDF deve carregar o registro individual daquele membro. No fechamento, emitir um único relatório por competência para assinatura Gov.br dos membros exigidos e juntada ao processo eletrônico próprio no SPED.

O responsável pelo Aprovisionamento informou que a Tesouraria e a Conformidade concordaram com a rotina de assinatura diária no Emprovex e fechamento mensal pelo Gov.br. Registrar a referência dessa concordância no processo institucional, quando disponível. O envio mensal ao SPED não altera os prazos de recebimento, liquidação ou pagamento aplicáveis.

## 2. Fluxo diário no celular

1. **Abrir o link do lote.** O endereço pode ser aberto no navegador, mas não exibe NF, dados da comissão nem documentos antes de autenticar e verificar a permissão. Usar link com validade e revogação. Encaminhar o link não transfere acesso ou poder de assinatura.
2. **Entrar com o Google.** Conta individual previamente vinculada à pessoa e à designação vigente na comissão, dentro da UG/setor correto. Verificar autorização no servidor em cada acesso e ao assinar. Sem conta compartilhada.
3. **Conferir o lote.** Exibir número do lote, quantidade de termos e relação de NFs com fornecedor, NF/série, NE, data do recebimento, itens e quantidades, valores e eventuais ressalvas. Permitir abrir cada PDF, sem exigir abertura individual para concluir. A lista e os PDFs devem corresponder à mesma versão fechada do lote. Nota pendente, rejeitada ou com recebimento parcial deve ficar identificada; o fluxo não transforma divergência em recebimento integral. Permitir devolver uma nota para correção sem bloquear as demais aptas.
4. **Declarar ciência.** Caixa obrigatória, desmarcada por padrão: “Declaro que li os termos relacionados neste lote e que minha assinatura se aplica individualmente a cada documento listado, respeitadas as ressalvas registradas.”
5. **Assinar digitalmente.** Ao tocar no botão, solicitar uma única verificação por passkey para o lote fechado. O dispositivo pede rosto, digital ou PIN, conforme sua configuração; ninguém digita uma chave permanente no Emprovex. A verificação precisa ocorrer no momento da ação. Não capturar selfie nem armazenar biometria. Sem confirmação válida, não assinar nem emitir comprovante.
6. **Receber o comprovante.** Após concluir a ação, enviar ao e-mail cadastrado do membro um comprovante com lote, nome, data/hora de Brasília, quantidade de documentos e relação de NFs com fornecedor, NF/série, NE e resultado/ressalva. Incluir link protegido para consulta dos termos. Não enviar PDFs fiscais como anexos por padrão. Se o e-mail falhar, manter a assinatura válida e permitir reenvio do comprovante, sem nova assinatura.

## 3. Evidência por arquivo e por membro

- Vincular a confirmação ao membro autenticado, ao texto da declaração, ao ID e à versão do lote e à lista exata de documentos com seus resumos criptográficos (hashes). Validar no servidor um desafio único e expirável, com verificação do usuário exigida, associado a esses dados. Guardar a hora do servidor e um identificador de verificação por documento. Impedir reutilização do desafio, assinatura duplicada por reenvio e troca de PDF depois da confirmação.
- Em **cada PDF do lote**, inserir registro visível individual com nome, função na comissão, data/hora, ID de verificação e indicação de “assinatura eletrônica registrada no Emprovex”. Preservar os originais, inclusive DANFE/XML, sem alterar seus arquivos. Aplicar o registro ao termo de recebimento e às vias do lote geradas pelo Emprovex, com evidência consultável por pessoa autorizada.
- A passkey comprova a autenticação e a confirmação vinculada ao lote; **ela não gera, por si só, uma assinatura PAdES individual reconhecida no painel de assinaturas do leitor de PDF**. Não chamar carimbo visual, trilha de auditoria ou selo do servidor de assinatura Gov.br/ICP-Brasil do membro. Se a OM exigir assinatura criptográfica individual embutida no PDF, isso pede integração própria com provedor de assinatura e aprovação institucional do método antes do uso. O botão deve deixar claro que, no fluxo diário, trata-se da assinatura eletrônica do Emprovex.
- Cada membro assina por si; o sistema mostra quem já confirmou e quem falta. Correção do conteúdo gera nova versão e nova confirmação dos membros exigidos; preservar versões anteriores como substituídas, sem sobrescrever. Se houver falha na geração de um PDF, não declarar o lote completo nem enviar comprovante de conclusão até confirmar todos os arquivos; permitir retomada sem duplicar registros.

## 4. Fechamento mensal e SPED

- Documento: **Relatório Mensal da Comissão de Recebimento de Gêneros — [mês] de [ano]**. Incluir OM/UG, competência, identificação do ato de designação, composição da comissão e identificação dos lotes. Consolidar os recebimentos por NF e por item: fornecedor, NF/série, NE, descrição, unidade, quantidade, valores, data, situação e ressalvas. Listar os registros individuais de cada membro com data/hora, referência do termo e versão. Separar pendências, recusas, recebimentos parciais e correções; não contá-los como aceites integrais.
- Gerar o PDF de fechamento com campos identificados para os membros exigidos. Cada um assina **uma vez no Gov.br no mesmo PDF consolidado**, preservando as assinaturas já feitas. Validar o arquivo final e manter a versão assinada intacta; não reimprimir para PDF.
- Juntar o relatório final assinado ao **processo eletrônico próprio do Exército no SPED**. Inicialmente, prever exportação e juntada pelo responsável, sem depender de integração. Registrar no Emprovex o número do processo e a referência/data de juntada. Manter os termos individuais e comprovantes recuperáveis pelo vínculo com o relatório.

## 5. Critérios de aceite para implementação

- Em celular, um membro autorizado abre um lote, escolhe quais PDFs visualizar, marca a declaração e confirma todos os documentos do lote com uma única solicitação de passkey.
- Link encaminhado, conta não designada ou de outra UG não expõe documentos nem permite assinar. Lote modificado depois da conferência não aceita a confirmação anterior.
- Conferência independente mostra autoria individual em cada PDF, com trilha auditável. Repetir a ação ou reenviar o e-mail não duplica assinaturas. Nova versão preserva o histórico.
- Comprovante chega somente ao membro correto e reflete exatamente o que ele assinou. Nenhuma imagem, modelo biométrico ou PIN do dispositivo é armazenado.
- Um mês pode ser fechado com todas as NFs e itens rastreáveis até seus termos, assinado pelo Gov.br e juntado ao SPED. Nenhuma pendência aparece como aceite.

**Referências:** [WebAuthn — W3C](https://www.w3.org/TR/webauthn-3/) · [Assinatura eletrônica avançada — ITI](https://www.gov.br/iti/pt-br/assuntos/assinatura-eletronica-avancada/assinatura-eletronica-avancada) · [Verificador de assinaturas — ITI](https://validar.iti.gov.br/) · [Lei nº 14.133/2021, art. 140](https://www.planalto.gov.br/ccivil_03/_ato2019-2022/2021/lei/l14133.htm#art140) · [LGPD](https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709compilado.htm).
