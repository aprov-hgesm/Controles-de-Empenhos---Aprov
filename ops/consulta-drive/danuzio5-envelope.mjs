// Preparador compartilhado pelo remetente e pela homologação. Nenhum OAuth,
// acesso ao Drive ou lançamento fiscal é criado por este módulo.
import {createHash} from 'node:crypto';
import {validarNotaPreparada} from '../../lib/server/consulta-drive/notaPreparada.mjs';
import {reservation} from './inbox-drive.mjs';
const id=/^[A-Za-z0-9_-]{1,100}$/;
const digest=b=>createHash('sha256').update(b).digest('hex');
const pdfLimit=10*1024*1024;
const assert=(ok,message)=>{if(!ok)throw new Error(message);};
export function prepareFiscalEnvelope({workspace,ug,packageId,origin,sourceId,gmailThreadId,neRefs=[],note,pdf,dryRun=false}, scope={workspace:'hgesm-aprov',ug:'160416'}){
 assert(workspace===scope.workspace&&ug===scope.ug,'Conta fundadora não corresponde ao escopo.');
 assert(typeof packageId==='string'&&id.test(packageId)&&typeof sourceId==='string'&&id.test(sourceId),'Identidade da origem inválida.');
 assert(typeof dryRun==='boolean','Modo de envio inválido.');
 assert(origin==='gmail'||origin==='chat','Origem fiscal inválida.');
 assert(gmailThreadId===undefined||origin==='gmail'&&typeof gmailThreadId==='string'&&/^[a-f0-9]{16,32}$/i.test(gmailThreadId),'Conversa do Gmail inválida.');
 assert(Array.isArray(neRefs)&&neRefs.length<=8&&neRefs.every(v=>typeof v==='string'&&/^20\d{2}NE\d{1,6}$/i.test(v)),'Referência de NE inválida.');
 assert(Buffer.isBuffer(pdf)&&pdf.length>5&&pdf.length<=pdfLimit&&pdf.subarray(0,5).toString()==='%PDF-','Arquivo original não é um PDF válido.');
 assert(validarNotaPreparada(note).ok,'Ficha não passou na validação; não preparar para cadastro.');
 const original=Buffer.from(pdf), rawNote=JSON.stringify(note); // freeze input values before the first upload
 const sha256=digest(original), jobId=origin+'-'+digest(Buffer.from([workspace,ug,dryRun?'simulacao':'entrada',sourceId,sha256].join(':')));
 const manifest=fileId=>{
  assert(typeof fileId==='string'&&id.test(fileId),'ID do PDF não confirmado pelo Drive.');
  const value=Buffer.from(JSON.stringify({version:1,id:jobId,workspace,ug,origem:origin,operacao:dryRun?'simular-entrada-fiscal':'pre-cadastrar-nf',
   parametros:{fileId,sha256,documentoOrigem:'pdf',...(neRefsSnapshot.length?{referenciasNe:neRefsSnapshot}:{}),...(gmailThreadId?{gmailThreadId}:{}),notaPreparada:JSON.parse(rawNote)}}));
  assert(value.length<=64000,'Pacote acima do limite de leitura.');
  return value;
 };
 const neRefsSnapshot=[...new Set(neRefs.map(v=>v.toUpperCase()))];
 manifest('x'.repeat(100)); // fail before any write if even the worst-case envelope is too large
 return {jobId,packageId,sha256,original,manifest,reserve:Buffer.from(reservation(packageId,'receipt'))};
}
// Writer binds the target to the private Entrada package, checks ownership and
// upserts by exact filename and content. It must verify persisted bytes before
// returning an ID. The last write commits the submission, never the invoice.
export async function publishFiscalEnvelope(prepared,writer){
 const write=(name,mime,bytes)=>writer.putVerified({packageId:prepared.packageId,name,mime,bytes,sha256:digest(bytes)});
 const original=Buffer.from(prepared.original);
 assert(digest(original)===prepared.sha256,'PDF original alterado antes da entrega.');
 const fileId=await write('danfe.pdf','application/pdf',original);
 const manifest=prepared.manifest(fileId);
 await write('reserva-resultado.json','application/json',Buffer.from(prepared.reserve));
 await write('solicitacao.json','application/json',manifest);
 return {id:prepared.jobId,fileId,sha256:prepared.sha256};
}
