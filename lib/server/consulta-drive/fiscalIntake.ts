import {pendingResetPath,packageResetPath,legacyPackageQueueId,discardedPackageMessage} from './pendingReset';
// Isolated preview of the private-folder -> fiscal queue handoff. No financial write on ingest.
import {createHash} from 'node:crypto';
import {validarNotaPreparada} from './notaPreparada.mjs';
import {extractDanfe} from '../../../ops/consulta-drive/danfe-extract.mjs';
import {MAX_WORKSPACE_PDF_UPLOAD_BYTES,assertWorkspacePdfIsSafeForStorage} from '../../pdfSecurity';
import {fiscalIdentity,fiscalKey,classifyFiscalCollision} from '../../danfeIdentity';
import {FiscalFirestore,fiscalEmulator,requireFiscal,type Data} from './fiscalFirestore';
import {gateData,fiscalMeta,confirmFiscalReceipt} from './fiscalReceipt';
import {stageFiscalPdf} from './fiscalStage';
import {verifyDefinitivePdf} from './fiscalPdf';
import {conciliar,conciliarEntradaFiscal} from '../../consulta-drive/conciliacao';
import {d4OperationalEnabled,d4PreviewEnabled} from './d4Contracts.mjs';
import type {Empenho} from '../../types';

export const INPUT_FOLDER='prisma-private-input-demo';
export type Origin='chat-pdf'|'gmail-pdf'|'foto-pdf'|'drive-pdf';
const hashOf=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex');
const idOf=(hash:string)=>hash.slice(0,8)+'-'+hash.slice(8,12)+'-'+hash.slice(12,16)+'-'+hash.slice(16,20)+'-'+hash.slice(20,32);
export type OriginalReader={readPdf(packageId:string,fileId:string):Promise<{bytes:Buffer;name:string}>};
export function operationalInboxEnabled(){return d4OperationalEnabled(process.env)&&!fiscalEmulator();}
export function previewInboxEnabled(){return d4PreviewEnabled(process.env)&&!fiscalEmulator();}
function enabled(originals?:OriginalReader){requireFiscal(fiscalEmulator()||!!originals&&operationalInboxEnabled(),409,'Entrada privada não autorizada.');}
function validOrigin(origin:unknown):origin is Origin{return origin==='chat-pdf'||origin==='gmail-pdf'||origin==='foto-pdf'||origin==='drive-pdf';}
export function draftReady(meta:Data,gate:ReturnType<typeof gateData>){
  if(!Array.isArray(meta.warnings)||meta.warnings.length!==0)return false;
  try{fiscalMeta({...meta,reviewed:true,seriesVerified:true},gate);return true;}catch{return false;}
}
// Provider fixture mirrors the private folder boundary; never reads a live Drive.
export async function readPrivateDemoInput(db:FiscalFirestore,fileId:string){
  enabled();
  const doc=await db.get(db.path('fiscalTestPdf',fileId)),m=doc?.data.metadata;
  requireFiscal(doc&&m?.id===fileId&&m.mimeType==='application/pdf'&&m.trashed===false&&
    m.parents?.length===1&&m.parents[0]===INPUT_FOLDER&&m.workspace===db.scope.workspace&&m.ug===db.scope.ug&&
    m.permissions?.length===1&&m.permissions[0].type==='user'&&m.permissions[0].role==='owner'&&validOrigin(m.origin)&&
    typeof doc.data.base64==='string'&&doc.data.base64.length<=700000,403,'Documento fora da pasta privada de teste.');
  const bytes=Buffer.from(doc.data.base64,'base64');
  requireFiscal(bytes.length===Number(m.size)&&bytes.length<=500000,422,'Tamanho da entrada inválido.');
  return {bytes,origin:m.origin as Origin,name:String(m.name||'danfe.pdf').slice(0,180)};
}
export async function ingestPrivateDemoInput(db:FiscalFirestore,fileId:string){
  return ingestDemoPdf(db,fileId,await readPrivateDemoInput(db,fileId));
}
export async function ingestDemoPdf(db:FiscalFirestore,fileId:string,input:{bytes:Buffer;origin:Origin;name:string}){
  enabled();
  return ingestPdf(db,fileId,input);
}
export async function ingestOperationalPdf(db:FiscalFirestore,packageId:string,fileId:string,input:{bytes:Buffer;origin:Origin;name:string},originals:OriginalReader){
  enabled(originals);requireFiscal(operationalInboxEnabled()&&/^[A-Za-z0-9_-]{1,200}$/.test(packageId)&&/^[A-Za-z0-9_-]{1,200}$/.test(fileId),403,'Referência privada inválida.');
  return ingestPdf(db,fileId,input,packageId);
}
type InboxProvenance = { referenciasNe?: string[]; gmailThreadId?: string };
export async function ingestPreviewPdf(db:FiscalFirestore,packageId:string,fileId:string,input:{bytes:Buffer;origin:Origin;name:string},originals:OriginalReader,provenance?:InboxProvenance,notaPreparada?:unknown){
  requireFiscal((previewInboxEnabled()||fiscalEmulator())&&!!originals&&/^[A-Za-z0-9_-]{1,200}$/.test(packageId)&&/^[A-Za-z0-9_-]{1,200}$/.test(fileId),403,'Pré-cadastro piloto não autorizado.');
  return ingestPdf(db,fileId,input,packageId,true,provenance,notaPreparada);
}
async function ingestPdf(db:FiscalFirestore,fileId:string,input:{bytes:Buffer;origin:Origin;name:string},packageId?:string,preview=false,provenance?:InboxProvenance,notaPreparada?:unknown){
  const {bytes,origin,name}=input;
  requireFiscal(Buffer.isBuffer(bytes)&&bytes.length<=(packageId?MAX_WORKSPACE_PDF_UPLOAD_BYTES:500000)&&validOrigin(origin)&&typeof name==='string'&&name.length<=180,422,'PDF de entrada inválido.');
  const file=new File([new Uint8Array(bytes)],name,{type:'application/pdf'});
  await assertWorkspacePdfIsSafeForStorage(file);
  const sha=hashOf(bytes),id=idOf(sha),path=db.path('fiscalQueue',id),rawPath=packageId?null:db.path('fiscalTestPdf','input-'+sha);
  const gatePath=db.path('settings','fiscalReceiptV2');
  const prepared=preview&&notaPreparada!==undefined?validarNotaPreparada(notaPreparada):null;
  // A private package can carry an upstream reading in pilot mode. An invalid
  // reading goes to the queue as an exception, not to a silent second OCR.
  const metadata:Data=prepared
    ? {...(prepared.ok?prepared.metadata:{itens:[],warnings:[prepared.motivo]}),reviewed:false,seriesVerified:false}
    : {...extractDanfe(bytes).metadata,reviewed:false,seriesVerified:false};
  if(prepared)metadata.readingSource='chat-structured';
  return db.transaction(async tx=>{
    const [g,old,raw]=await tx.getMany([gatePath,path,...(rawPath?[rawPath]:[])]);
    const [reset,...discarded]=await tx.getMany([pendingResetPath(db,id),...(packageId?[packageResetPath(db,packageId),pendingResetPath(db,legacyPackageQueueId(packageId))]:[])]);
     requireFiscal(!discarded[0]&&discarded[1]?.data.legacyPackageDiscard!==true,409,discardedPackageMessage);
     const gate=preview?null:gateData(g?.data,db.scope.ug);
    if(old){
      requireFiscal(old.data.ug===db.scope.ug&&(old.data.inputSha===sha||old.data.pdf?.storage?.sha256===sha),409,'Identidade documental divergente.');
      return {id,state:old.data.state,duplicate:true,recordKey:old.data.recordKey||null};
    }
    const identity=fiscalIdentity(metadata);
    const invoice=identity?(await tx.getMany([db.path('invoices',fiscalKey(identity))]))[0]:null;
    if(invoice&&invoice.data.fiscalUg===db.scope.ug&&invoice.data.notaFiscalPdf?.storage?.sha256===sha)return {id,state:'existente',duplicate:true,recordKey:invoice.data.recordKey};
    const peers=await tx.list('fiscalQueue');
    const conflicting=!!identity&&peers.some(q=>q.data.ug===db.scope.ug&&!['rejeitada','confirmada'].includes(q.data.state)&&
      fiscalIdentity(q.data.metadata)&&fiscalKey(fiscalIdentity(q.data.metadata)!)===fiscalKey(identity));
    const state=!preview&&gate&&!invoice&&!conflicting&&draftReady(metadata,gate)?'recebida':'revisão manual';
    if(preview)metadata.warnings=[...(metadata.warnings||[]),'Pré-cadastro piloto: confirmação fiscal bloqueada.'];
    if(rawPath){if(!raw)tx.put(rawPath,{base64:bytes.toString('base64'),sha,ug:db.scope.ug,workspace:db.scope.workspace});
    else requireFiscal(raw.data.sha===sha&&raw.data.ug===db.scope.ug&&raw.data.base64===bytes.toString('base64'),409,'Original divergente.');}
    tx.put(path,{ug:db.scope.ug,state,revision:(Number(reset?.data.lastRevision)||0)+1,origin,metadata,inputSha:sha,inputName:name,inputFileId:fileId,...(packageId?{inputPackageId:packageId,inputSize:bytes.length,inputProvider:'drive-private-package'}:{}),draft:true,...(preview?{previewOnly:true,...(provenance?{provenance}: {})}:{}),createdAt:new Date().toISOString()});
    return {id,state,duplicate:false,recordKey:null};
  });
}
export async function draftBytes(db:FiscalFirestore,row:Data,originals?:OriginalReader){
  if(!((previewInboxEnabled()||fiscalEmulator())&&row.previewOnly===true&&originals))enabled(originals);
  requireFiscal(row.ug===db.scope.ug&&/^[a-f0-9]{64}$/.test(row.inputSha),403,'Original fora da UG.');
  if(row.inputProvider==='drive-private-package'){
    requireFiscal(originals&&(operationalInboxEnabled()||(previewInboxEnabled()||fiscalEmulator())&&row.previewOnly===true)&&typeof row.inputPackageId==='string'&&typeof row.inputFileId==='string',403,'Original privado indisponível.');
    const {bytes}=await originals.readPdf(row.inputPackageId,row.inputFileId);
    requireFiscal(bytes.length===row.inputSize&&bytes.length<=MAX_WORKSPACE_PDF_UPLOAD_BYTES&&hashOf(bytes)===row.inputSha,409,'Original alterado.');return bytes;
  }
  requireFiscal(fiscalEmulator(),403,'Original fora do armazenamento operacional.');
  const raw=await db.get(db.path('fiscalTestPdf','input-'+row.inputSha));
  requireFiscal(raw?.data.ug===db.scope.ug&&raw.data.workspace===db.scope.workspace&&typeof raw.data.base64==='string',404,'Original não encontrado.');
  const bytes=Buffer.from(raw.data.base64,'base64');
  requireFiscal(bytes.length<=500000&&hashOf(bytes)===row.inputSha,409,'Original alterado.');
  return bytes;
}
// Correction is a queue-only CAS; no document staging, invoice or balance mutation.
export async function correctDraft(db:FiscalFirestore,id:string,revision:number,submitted:unknown,reason:string,originals?:OriginalReader,manualAllocation=false){
  enabled(originals);
  requireFiscal(typeof reason==='string'&&reason.length<=500,422,'Correção inválida.');
  const v=submitted as Data;
  requireFiscal(v&&typeof v==='object'&&v.reviewed===true&&v.seriesVerified===true&&Array.isArray(v.itens)&&v.itens.length>=1&&v.itens.length<=100,422,'Confira o PDF original e a série.');
  const field=(value:unknown,max:number)=>{requireFiscal(typeof value==='string'&&value.trim().length>0&&value.length<=max,422,'Campo fiscal inválido.');return value.trim();};
  const metadata={emitente:field(v.emitente,24),destinatario:field(v.destinatario,24),serie:v.serie==='NFSE'?'NFSE':field(v.serie,3),numero:field(v.numero,9),data:field(v.data,10),total:field(v.total,26),reviewed:true,seriesVerified:true,
    itens:v.itens.map((i:Data)=>{requireFiscal(i&&typeof i==='object',422,'Item fiscal inválido.');return {description:field(i.description,500),unit:field(i.unit,24),quantity:field(i.quantity,26),price:field(i.price,26),...(manualAllocation?{itemId:field(i.itemId,200)}:{})};})};
  const path=db.path('fiscalQueue',id),gatePath=db.path('settings','fiscalReceiptV2');
  const observed=await db.get(path);
  requireFiscal(observed?.data.ug===db.scope.ug&&observed.data.draft===true&&observed.data.revision===revision&&!['confirmada','rejeitada'].includes(observed.data.state),409,'Pré-cadastro alterado ou encerrado.');
  await draftBytes(db,observed.data,originals);
  return db.transaction(async tx=>{
    const [g,current]=await tx.getMany([gatePath,path]),gate=gateData(g?.data,db.scope.ug);
    requireFiscal(current&&current.updateTime===observed.updateTime&&current.data.revision===revision&&current.data.ug===db.scope.ug,409,'Pré-cadastro alterado.');
    const meta=fiscalMeta(metadata,gate);
    const [invoice]=await tx.getMany([db.path('invoices',fiscalKey(meta))]);
    const peers=await tx.list('fiscalQueue');
    const conflict=!!invoice||peers.some(q=>q.path!==path&&q.data.ug===db.scope.ug&&!['confirmada','rejeitada'].includes(q.data.state)&&classifyFiscalCollision(meta,q.data.metadata||{},true)!=='distinct');
    const warnings=conflict?['Outra nota ou pendência com identidade fiscal conflitante: revisar antes de confirmar.']:[];
    tx.put(path,{...current.data,extractedMetadata:current.data.extractedMetadata||current.data.metadata,metadata:{...meta,warnings},state:conflict?'revisão manual':'recebida',revision:revision+1,reason:reason.trim()||'Dados conferidos pelo usuário.',lastCorrection:{uid:db.scope.uid,at:new Date().toISOString(),previousRevision:revision,inputSha:current.data.inputSha}});
    return true;
  });
}
// Called only by the authenticated human confirmation path. Existing fiscal transaction remains authoritative.
export async function confirmDraft(db:FiscalFirestore,request:Request,id:string,revision:number,empenho:string,empenhoRevision:number,originals?:OriginalReader){
  enabled(originals);
  const path=db.path('fiscalQueue',id),gatePath=db.path('settings','fiscalReceiptV2');
  const row=await db.get(path);
  requireFiscal(row?.data.draft===true&&row.data.state==='recebida'&&row.data.revision===revision&&row.data.ug===db.scope.ug,409,'Pré-cadastro alterado.');
  const gate=gateData((await db.get(gatePath))?.data,db.scope.ug);
  requireFiscal(draftReady(row.data.metadata,gate)&&(fiscalEmulator()||row.data.metadata.reviewed===true&&row.data.metadata.seriesVerified===true),409,'Conferência documental necessária.');
  const meta=fiscalMeta({...row.data.metadata,reviewed:true,seriesVerified:true},gate);
  const eligible=await db.transaction(tx=>tx.list('empenhos'));
  const note={cnpj:meta.emitente,linhas:meta.itens.map(i=>({descricao:i.description,unidade:i.unit,quantidade:i.quantity,precoUnitario:i.price,...(row.data.automaticException===true&&row.data.lastCorrection&&i.itemId?{itemId:i.itemId}:{})}))};
  const refs=row.data.automaticException===true?[empenho]:undefined;
  const comparison=refs?conciliarEntradaFiscal(note,eligible.map(e=>e.data as Empenho),refs):conciliar(note,eligible.map(e=>e.data as Empenho));
  requireFiscal(comparison.resultado==='unico'&&comparison.candidatos.some(c=>c.empenhoId===empenho&&c.revisao===empenhoRevision&&c.situacao==='compativel'),409,'Empenho ou saldo mudou. Atualize a fila.');
  const bytes=await draftBytes(db,row.data,originals),form=new FormData();
  form.set('pdf',new File([new Uint8Array(bytes)],row.data.inputName,{type:'application/pdf'}));
  for(const [key,value] of Object.entries({emitente:meta.emitente,serie:meta.serie,numero:meta.numero,empenho}))form.set(key,value);
  const automatic=row.data.automaticException===true&&typeof row.data.definitiveFileId==='string';
  const session=automatic?await (await import('./d4Runtime')).openD4Session():null;
  const storageRequest=session?new Request('http://localhost/d4-review',{headers:{'x-emprovex-drive-token':session.token}}):request;
  const pdf=await stageFiscalPdf(db,storageRequest,form,automatic?{existingPrivateFileId:row.data.definitiveFileId}:undefined);
  if(automatic)return confirmFiscalReceipt(db,{channel:'import',queueId:id,revision,empenho,empenhoRevision,pdf},p=>verifyDefinitivePdf(db,storageRequest,p,true),undefined,{origin:row.data.origin==='gmail-pdf'?'gmail':'chat',references:[empenho]});
  const nextRevision=revision+1;
  await db.transaction(async tx=>{
    const [current,g]=await tx.getMany([path,gatePath]);
    const currentGate=gateData(g?.data,db.scope.ug);
    requireFiscal(current?.updateTime===row.updateTime&&current.data.draft===true&&currentGate.invoicesFolderId===gate.invoicesFolderId&&currentGate.recipientCnpj===gate.recipientCnpj,409,'Pré-cadastro ou configuração alterados.');
    tx.put(path,{...current.data,draft:false,metadata:meta,pdf,revision:nextRevision,reviewedBy:db.scope.uid,reviewedAt:new Date().toISOString()});
  });
  return confirmFiscalReceipt(db,{channel:'import',queueId:id,revision:nextRevision,empenho,empenhoRevision},p=>verifyDefinitivePdf(db,storageRequest,p));
}
