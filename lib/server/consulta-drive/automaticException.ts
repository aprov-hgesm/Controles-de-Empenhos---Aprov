import {pendingResetPath,packageResetPath,legacyPackageQueueId,discardedPackageMessage} from './pendingReset';
import {createHash} from 'node:crypto';
import type {InboxTransport} from './inboxProcessor';
import {FiscalFirestore,requireFiscal,type Data} from './fiscalFirestore';
import {validarNotaPreparada,recuperarDadosNota} from './notaPreparada.mjs';
import {assertWorkspacePdfIsSafeForStorage} from '../../pdfSecurity';
import {recoverableServiceDraft} from './serviceRecovery';
const hash=(bytes:Uint8Array|string)=>createHash('sha256').update(bytes).digest('hex');
const uuid=(h:string)=>[h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20,32)].join('-');
// Persist before moving the package; replay never overwrites human corrections.
export async function recordAutomaticException(db:FiscalFirestore,transport:InboxTransport,packageId:string,raw:Data,reason:string){
 const p=raw.parametros,missing=raw.operacao==='registrar-pendencia-fiscal';
 const parsed=missing?null:validarNotaPreparada(p.notaPreparada);
 const metadata:Data=parsed?.ok?{...parsed.metadata}:missing?{numero:p.numero,itens:[],warnings:[]}:{...recuperarDadosNota(p.notaPreparada),operacaoLeitura:'revisar'};
 let original:Data={};
 if(!missing){
  const file=await transport.readPdf(packageId,p.fileId),sha=hash(file.bytes);
  if(sha===p.sha256){
   try{await assertWorkspacePdfIsSafeForStorage(new File([new Uint8Array(file.bytes)],file.name,{type:'application/pdf'}));
   original={inputSha:sha,inputName:file.name,inputFileId:p.fileId,inputPackageId:packageId,inputSize:file.bytes.length,inputProvider:'drive-private-package',draft:true,definitiveFileId:p.definitiveFileId};}catch{/* Invalid PDF remains a non-confirmable warning. */}
  }
 }
 const id=uuid(original.inputSha||hash('d5:'+packageId)),path=db.path('fiscalQueue',id);
 const provenance={referenciasNe:Array.isArray(p.referenciasNe)?p.referenciasNe:[],...(raw.source?{sourceId:raw.source.id,receivedAt:raw.source.receivedAt,...(raw.origem==='gmail'?{gmailThreadId:raw.source.id}:{})}:{})};
 await db.transaction(async tx=>{
  const [old,reset,discarded,legacy]=await tx.getMany([path,pendingResetPath(db,id),packageResetPath(db,packageId),pendingResetPath(db,legacyPackageQueueId(packageId))]);
  if(discarded||legacy?.data.legacyPackageDiscard===true)return;
  if(old){
   requireFiscal(old.data.ug===db.scope.ug&&(!original.inputSha||old.data.inputSha===original.inputSha||old.data.pdf?.storage?.sha256===original.inputSha),409,'Pendência documental divergente.');
   if(['confirmada','rejeitada'].includes(old.data.state))return;
   if(old.data.automaticException===true){
    if(parsed?.ok&&metadata.operacaoLeitura==='servico-indicado'&&original.inputSha&&
      recoverableServiceDraft(old.data,{origin:raw.origem,references:provenance.referenciasNe,packageId,fileId:p.fileId},
       metadata,original.inputSha,p.definitiveFileId,db.scope.ug)){
     const warnings=(Array.isArray(old.data.metadata?.warnings)?old.data.metadata.warnings:[]).filter((w:unknown)=>w!==old.data.automaticReason);
     tx.put(path,{...old.data,extractedMetadata:old.data.extractedMetadata||old.data.metadata,
      metadata:{...old.data.metadata,...metadata,reviewed:false,seriesVerified:false,warnings:[...new Set([...warnings,reason])]},
      automaticReason:reason,revision:old.data.revision+1});
     return;
    }
    if(old.data.state==='revisão manual'&&old.data.draft===true&&!old.data.reason&&!old.data.lastCorrection&&
      old.data.inputPackageId===packageId&&old.data.inputSha===original.inputSha&&(old.data.automaticReason!==reason||!old.data.metadata?.emitente&&!!metadata.emitente)){
     const m=old.data.metadata||{};
     const warnings=(Array.isArray(m.warnings)?m.warnings:[]).filter((w:unknown)=>w!==old.data.automaticReason);
     tx.put(path,{...old.data,metadata:{...metadata,...m,...Object.fromEntries(Object.entries(metadata).filter(([key,value])=>value!==undefined&&(!m[key]||key==='itens'&&Array.isArray(m.itens)&&!m.itens.length))),warnings:[...warnings,reason]},automaticReason:reason,revision:old.data.revision+1});
    }
    return;
   }
   if(old.data.previewOnly!==true||old.data.revision!==1){
    tx.put(path,{...old.data,automaticException:true,automaticReason:reason,provenance:{...old.data.provenance,...provenance},revision:old.data.revision+1});return;
   }
  }
  tx.put(path,{...original,inputPackageId:packageId,ug:db.scope.ug,state:'revisão manual',revision:old?old.data.revision+1:(Number(reset?.data.lastRevision)||0)+1,origin:raw.origem+'-pdf',metadata:{...metadata,reviewed:false,seriesVerified:false,warnings:[...(metadata.warnings||[]),reason]},automaticException:true,automaticReason:reason,provenance,createdAt:old?.data.createdAt||new Date().toISOString()});
 });
 return id;
}
