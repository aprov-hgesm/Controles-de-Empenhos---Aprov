// Only expose bounded, user-facing messages from the canonical fiscal reader.
const SAFE_REASONS=new Set([
 'Reserva privada indisponível.','Reserva privada divergente.','Nota Fiscal não localizada.',
 'PDF indisponível ou sem vínculo de integridade.','Documento fora do armazenamento privado autorizado.',
 'PDF temporariamente indisponível.','Tamanho do PDF divergente.','Integridade do PDF não comprovada.',
 'Não foi possível acessar o PDF com segurança.','Reconecte o Drive do setor.',
 'Metadados do PDF indisponíveis.','Operação fiscal indisponível.','Acesso fiscal não autorizado.',
 'Acesso ao PDF não autorizado ou indisponível.','PDF original da NE não localizado.',
 'PDF da NE fora do vínculo privado.','Original indisponível.','Integridade do original não confirmada.',
 'Anexo sem vínculo privado verificável.','Anexo fora do vínculo privado.','Anexo indisponível.',
 'Tamanho divergente.','Integridade do anexo não confirmada.',
 'PDF da NE indisponível para o consolidado de teste.'
]);
export function receiptPdfDiagnostic({nf,ne,kind,status,reason}) {
 let detail=SAFE_REASONS.has(reason)?reason:status===401?'Reconecte o Drive do setor.':status===403?'Acesso ao documento privado não autorizado.':'Documento privado indisponível. Confira o vínculo e tente novamente.';
 return `NF ${nf} · NE ${ne} — ${kind}: ${detail}`;
}
