// WhatsApp-ready text. Only the currently available individual links are used.
export function receiptInviteMessage(members,{synthetic=false}={}){
 if(!members.length)return '';
 return [
 synthetic?'Olá! Seguem os links da remessa de teste do Emprovex (sem efeito oficial).':'Olá! Seguem os links individuais da nossa remessa de notas fiscais para assinatura:',
 '',
 ...members.flatMap(m=>[m.name+(m.role?' — '+m.role:''),m.url,'']),
 'Como assinar:',
 '1. Abra o link abaixo do seu nome e entre com sua conta Google pessoal cadastrada.',
 '2. Confira as notas, desenhe sua assinatura, marque a declaração e assine a remessa uma única vez.',
 '3. Baixe a declaração e assine o PDF pelo Gov.br.',
 '4. Volte ao mesmo link e envie o PDF assinado no campo indicado. Depois, toque em Concluir e sair.',
 '',
 'Se tiver dificuldade, avise o Aprovisionamento. Cada membro deve usar somente seu próprio link.'
 ].join('\n');
}
