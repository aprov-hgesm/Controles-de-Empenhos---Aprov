import {pendingResetPath,packageResetPath,legacyPackageQueueId,discardedPackageMessage} from './pendingReset';
import { createHash } from 'node:crypto';
import type { Empenho, Invoice, InvoicePdfDocument } from '../../types';
import { fiscalIdentity,fiscalKey,fiscalNumberGroup,classifyFiscalCollision } from '../../danfeIdentity';
import { normalizeSupplierCnpj,isValidSupplierCnpj,normalizeInvoiceNumber } from '../../invoiceIdentity';
import { buildNextEmpenho,assertEmpenhoRevision } from '../../empenhoConcurrency';
import { conciliar, conciliarEntradaFiscal } from '../../consulta-drive/conciliacao';
import { FiscalFirestore,FiscalError,requireFiscal,type Data } from './fiscalFirestore';
import {recoverableServiceDraft,pendingIdentityReason} from './serviceRecovery';
import {roundFiscalLineCents} from '../../consulta-drive/fiscalMoney.mjs';

type FiscalLine={description:string;unit:string;quantity:string;price:string;itemId?:string};
export type FiscalMeta={emitente:string;destinatario:string;serie:string;numero:string;data:string;total:string;seriesVerified:boolean;reviewed:boolean;itens:FiscalLine[]};
export type ReceiptInput={channel:'manual'|'import';empenho:string;empenhoRevision:number;metadata?:FiscalMeta;pdf?:InvoicePdfDocument;queueId?:string;revision?:number};
export type Gate={enabled:boolean;ug:string;recipientCnpj:string;invoicesFolderId:string};
export type ReceiptResult={state:'confirmada'|'existente';invoice:Invoice;empenho?:Empenho};
// Private, same-UG diagnostic; the public fiscal denial remains unchanged.
export class FiscalQueueConflict extends FiscalError {
  readonly blockingQueueId:string;
  readonly conflictKind:'current-draft'|'other-pending'|'changed-draft';
  constructor(blockingQueueId:string,conflictKind:'current-draft'|'other-pending'|'changed-draft'){super(409,pendingIdentityReason);this.blockingQueueId=blockingQueueId;this.conflictKind=conflictKind;}
}
const scale=10, factor=BigInt(10)**BigInt(scale);
const norm=(s:unknown)=>typeof s==='string'?s.trim().replace(/\s+/g,' ').toUpperCase():'';
function exact(value:unknown):bigint {
  const s=String(value);
  requireFiscal((typeof value==='string'||typeof value==='number')&&/^\d{1,15}(\.\d{1,10})?$/.test(s),422,'Precisão fiscal não suportada.');
  const [a,b='']=s.split('.');return BigInt(a+b.padEnd(scale,'0'));
}
function num(n:bigint):number{
  const s=n.toString().padStart(scale+1,'0'),decimal=s.slice(0,-scale)+'.'+s.slice(-scale);
  const v=Number(decimal);requireFiscal(Number.isFinite(v)&&exact(v)===n,422,'Quantidade ou valor fora da precisão segura.');return v;
}
function date(s:unknown){requireFiscal(typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s,422,'Data fiscal inválida.');return s;}
export function fiscalMeta(m:unknown,gate:Gate):FiscalMeta {
  const v=m as FiscalMeta;const id=v&&fiscalIdentity(v);
  requireFiscal(id&&v.seriesVerified===true&&v.reviewed===true&&normalizeSupplierCnpj(v.destinatario)===gate.recipientCnpj&&isValidSupplierCnpj(gate.recipientCnpj)&&Array.isArray(v.itens)&&v.itens.length>0&&v.itens.length<=100,422,'Identidade, destinatário, série ou itens exigem revisão.');
  date(v.data);exact(v.total);
  for(const i of v.itens){requireFiscal(i&&norm(i.description)&&norm(i.unit)&&exact(i.quantity)>BigInt(0)&&exact(i.price)>=BigInt(0),422,'Item fiscal inválido.');}
  return {...v,...id,destinatario:gate.recipientCnpj};
}
function pdfValid(pdf:unknown,meta:FiscalMeta,gate:Gate,workspace:string,empenho:string):InvoicePdfDocument {
  const p=pdf as InvoicePdfDocument;const st=p?.storage;
  requireFiscal(p&&st?.provider==='google-drive'&&st.status==='active'&&st.workspaceId===workspace&&st.folderKey===gate.invoicesFolderId&&
    typeof st.objectKey==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(st.objectKey)&&typeof st.sha256==='string'&&/^[a-f0-9]{64}$/.test(st.sha256)&&
    p.invoiceId===meta.numero&&p.empenhoId===empenho&&p.contentType==='application/pdf'&&Number.isSafeInteger(p.size)&&p.size>5&&p.size<=10*1024*1024&&
    typeof p.originalName==='string'&&p.originalName.length<=200&&typeof p.id==='string'&&p.id.length<=200,422,'PDF definitivo sem vínculo privado válido.');
  return p;
}
export function gateData(data:Data|undefined,ug:string):Gate{
  requireFiscal(data?.enabled===true&&data.ug===ug&&isValidSupplierCnpj(data.recipientCnpj)&&typeof data.invoicesFolderId==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(data.invoicesFolderId),409,'Confirmação fiscal bloqueada para esta UG.');
  return {enabled:true,ug,recipientCnpj:normalizeSupplierCnpj(data.recipientCnpj),invoicesFolderId:data.invoicesFolderId};
}
const fingerprint=(m:FiscalMeta)=>createHash('sha256').update(JSON.stringify([m.emitente,m.serie,m.numero,m.destinatario,m.data,exact(m.total).toString(),m.itens.map(i=>[norm(i.description),norm(i.unit),exact(i.quantity).toString(),exact(i.price).toString()])])).digest('hex');
const samePdf=(a:InvoicePdfDocument,b:InvoicePdfDocument)=>a.storage?.objectKey===b.storage?.objectKey&&a.storage?.sha256===b.storage?.sha256&&a.size===b.size&&a.storage?.folderKey===b.storage?.folderKey;
export async function confirmFiscalReceipt(db:FiscalFirestore,input:ReceiptInput,verifyPdf:(pdf:InvoicePdfDocument,meta:FiscalMeta)=>Promise<void>,beforeCommit?:()=>void,intakeSource?:{origin:'gmail'|'chat';references:string[];packageId?:string;fileId?:string;recoveryQueueId?:string}):Promise<ReceiptResult>{
  requireFiscal(input&&['manual','import'].includes(input.channel)&&typeof input.empenho==='string'&&Number.isSafeInteger(input.empenhoRevision)&&input.empenhoRevision>=0,422,'Confirmação inválida.');
  const gatePath=db.path('settings','fiscalReceiptV2'),gate=gateData((await db.get(gatePath))?.data,db.scope.ug);
  const queuePath=input.channel==='import'&&typeof input.queueId==='string'?db.path('fiscalQueue',input.queueId):null;
  requireFiscal(input.channel==='manual'||queuePath&&Number.isSafeInteger(input.revision),422,'Pendência ou revisão inválida.');
  const observed=queuePath?await db.get(queuePath):null;
  requireFiscal(!queuePath||observed&&observed.data.ug===db.scope.ug,404,'Pendência não localizada.');
  const meta=fiscalMeta(queuePath?observed?.data.metadata:input.metadata,gate);
  const automaticDraft=!!(queuePath&&intakeSource&&observed?.data.automaticException===true&&observed.data.draft===true);
  const pdf=pdfValid(automaticDraft?input.pdf:queuePath?observed?.data.pdf:input.pdf,meta,gate,db.scope.workspace,input.empenho);
  requireFiscal(!automaticDraft||observed?.data.inputSha===pdf.storage!.sha256&&observed.data.definitiveFileId===pdf.storage!.objectKey,409,'Original da pendência divergente.');
  // All external storage checks precede the Firestore transaction. Inside it, bind the exact immutable digest/reference and revision.
  await verifyPdf(pdf,meta);
  const key=fiscalKey(meta),invoicePath=db.path('invoices',key),empPath=db.path('empenhos',input.empenho),lockPath=db.path('fiscalNumberLocks',fiscalNumberGroup(meta)),deletionLock=db.path('settings','empenhoDelete_'+input.empenho);
  const hash=fingerprint(meta),pdfLock=db.path('fiscalPdfLocks',pdf.storage!.sha256!),stagePath=db.path('fiscalPdfStaging',pdf.storage!.sha256!);
  return db.transaction(async tx=>{
    const [g,existing,emp,lock,deleted,pdfOwner,staged,queued]=await tx.getMany([gatePath,invoicePath,empPath,lockPath,deletionLock,pdfLock,stagePath,...(queuePath?[queuePath]:[])]);
    if(intakeSource?.packageId){const [discarded,legacy]=await tx.getMany([packageResetPath(db,intakeSource.packageId),pendingResetPath(db,legacyPackageQueueId(intakeSource.packageId))]);requireFiscal(!discarded&&legacy?.data.legacyPackageDiscard!==true,409,discardedPackageMessage);}
    const currentGate=gateData(g?.data,db.scope.ug);
    requireFiscal(currentGate.recipientCnpj===gate.recipientCnpj&&currentGate.invoicesFolderId===gate.invoicesFolderId,409,'Configuração fiscal alterada.');
    requireFiscal(staged&&staged.data.recordKey===key&&staged.data.ug===db.scope.ug&&staged.data.objectKey===pdf.storage!.objectKey&&staged.data.empenho===input.empenho&&staged.data.size===pdf.size&&staged.data.folderKey===gate.invoicesFolderId,409,'PDF não possui reserva documental definitiva.');
    if(queued){
      requireFiscal(queued.data.ug===db.scope.ug&&fingerprint(fiscalMeta(queued.data.metadata,currentGate))===hash&&(automaticDraft?queued.data.inputSha===pdf.storage!.sha256&&queued.data.definitiveFileId===pdf.storage!.objectKey:samePdf(pdf,queued.data.pdf)),409,'Evidência da pendência alterada.');
      if(queued.data.state==='confirmada'&&queued.data.recordKey===key&&existing?.data.fiscalFingerprint===hash)return {state:'existente',invoice:existing.data as Invoice};
      requireFiscal(queued.data.state==='recebida'&&queued.data.revision===input.revision&&queued.updateTime===observed?.updateTime,409,'Pendência vencida ou exige revisão.');
    }else requireFiscal(!queuePath,404,'Pendência não localizada.');
    const pending=await tx.list('fiscalQueue');
    const matching:typeof pending=[];
    const retried=new Set<string>();
    for(const q of pending){
      if(q.path===queuePath||q.data.ug!==db.scope.ug)continue;
      // Only a deliberate re-delivery of the exact private package can
      // resolve its own untouched automatic exception. A human rejection
      // or correction is never overridden by re-delivery.
      const samePackage=!!(intakeSource?.packageId&&intakeSource.fileId&&
        q.data.automaticException===true&&q.data.inputProvider==='drive-private-package'&&
        q.data.inputPackageId===intakeSource.packageId&&q.data.inputFileId===intakeSource.fileId&&
        q.data.inputSha===pdf.storage!.sha256&&q.data.definitiveFileId===pdf.storage!.objectKey);
      if(samePackage){
        requireFiscal(q.data.state!=='rejeitada',409,'NF rejeitada manualmente; não recadastrar automaticamente.');
        const oldServiceSheet=recoverableServiceDraft(q.data,intakeSource!,meta,pdf.storage!.sha256!,pdf.storage!.objectKey,db.scope.ug);
        if(intakeSource?.recoveryQueueId&&q.path===db.path('fiscalQueue',intakeSource.recoveryQueueId)&&!oldServiceSheet)throw new FiscalQueueConflict(intakeSource.recoveryQueueId,'changed-draft');
        if(!['confirmada','rejeitada'].includes(q.data.state)&&(q.data.reason||q.data.lastCorrection||q.data.reopenedBy||q.data.previousRejection))
          throw new FiscalQueueConflict(q.path.split('/').at(-1)!,'current-draft');
        if(q.data.state==='revisão manual'&&q.data.draft===true&&!q.data.reason&&!q.data.lastCorrection&&
          q.data.origin===intakeSource!.origin+'-pdf'&&(['venda-indicada','servico-indicado'].includes(q.data.metadata?.operacaoLeitura)||oldServiceSheet)&&
          (oldServiceSheet||q.data.metadata?.reviewed===false&&q.data.metadata?.seriesVerified===false)&&
          JSON.stringify(q.data.provenance?.referenciasNe)===JSON.stringify(intakeSource!.references)&&
          (oldServiceSheet||fingerprint(fiscalMeta({...q.data.metadata,reviewed:true,seriesVerified:true},currentGate))===hash)){
          matching.push(q);retried.add(q.path);continue;
        }
      }
      if(['confirmada','rejeitada'].includes(q.data.state))continue;
      if(q.data.automaticException===true&&!q.data.draft&&!q.data.pdf)continue; // A notice without evidence is not a second fiscal record.
      const m=q.data.metadata||{};
      if(normalizeInvoiceNumber(m.numero)!==meta.numero)continue;
      const collision=classifyFiscalCollision(meta,{emitente:m.emitente,numero:m.numero,serie:m.serie,seriesVerified:m.seriesVerified},true);
      if(collision==='distinct')continue;
      if(intakeSource&&q.data.previewOnly===true&&q.data.revision===1&&q.data.inputSha===pdf.storage!.sha256){
        const pilot=fiscalMeta({...m,reviewed:true,seriesVerified:true},currentGate);
        if(fingerprint(pilot)===hash){matching.push(q);continue;}
      }
      if(!(collision==='same'&&q.data.state==='recebida'&&fingerprint(fiscalMeta(m,currentGate))===hash))throw new FiscalQueueConflict(q.path.split('/').at(-1)!,'other-pending');
      matching.push(q);
    }
    if(intakeSource?.recoveryQueueId&&!retried.has(db.path('fiscalQueue',intakeSource.recoveryQueueId)))throw new FiscalQueueConflict(intakeSource.recoveryQueueId,'changed-draft');
    const closePending=(q:typeof pending[number])=>tx.put(q.path,{...q.data,...((automaticDraft&&q.path===queuePath)||retried.has(q.path)?{draft:false,pdf,extractedMetadata:q.data.extractedMetadata||q.data.metadata,metadata:{...q.data.metadata,...meta,reviewed:true,seriesVerified:true,warnings:[]},reviewedBy:db.scope.uid,reviewedAt:new Date().toISOString()}:{}),state:'confirmada',recordKey:key,revision:q.data.revision+1});
    if(existing){
      if(intakeSource)requireFiscal(existing.data.empenhoId===input.empenho&&existing.data.notaFiscalPdf&&samePdf(pdf,existing.data.notaFiscalPdf),409,'NF existente com outro vínculo ou documento.');
      requireFiscal(existing.data.fiscalFingerprint===hash&&existing.data.fiscalUg===db.scope.ug,409,'NF existente com divergência fiscal; revisar.');
      // Cross-channel replay never decrements again. A different pending source is explicitly resolved against the existing invoice.
      if(queued)closePending(queued);
      for(const q of matching)closePending(q);
      return {state:'existente',invoice:existing.data as Invoice};
    }
    // Explicit authenticated reopening + correction of this exact service draft,
    // never an automatic manifest flag, authorizes a new human confirmation.
    const reopenedService=meta.serie==='NFSE'&&automaticDraft&&queued?.data.reopenedBy===db.scope.uid&&queued.data.lastCorrection?.uid===db.scope.uid&&queued.data.lastCorrection?.inputSha===pdf.storage!.sha256&&Number.isSafeInteger(queued.data.reopenedRevision)&&queued.data.lastCorrection?.previousRevision>=queued.data.reopenedRevision;
    requireFiscal(!intakeSource||reopenedService||!Array.isArray(lock?.data.manualExclusions)||!lock.data.manualExclusions.some((s:unknown)=>s==='*'||s===meta.serie||meta.serie==='NFSE'&&typeof s==='string'),409,'NF excluída ou corrigida manualmente; não recadastrar automaticamente.');
    requireFiscal(!deleted,409,'Empenho em exclusão.');
    requireFiscal(!pdfOwner||pdfOwner.data.recordKey===key,409,'PDF já vinculado a outra identidade fiscal.');
    // Bounded transactional legacy scan: historical numbers/record keys may be padded and missing supplier/series.
    // No migration assumptions; saturation is fail-closed. Group lock serializes all series of the same number.
    const history=await tx.list('invoices');
    for(const old of history){
      const v=old.data;
      if(normalizeInvoiceNumber(v.id)!==meta.numero)continue;
      const result=classifyFiscalCollision(meta,{emitente:v.supplierCnpj,numero:v.id,serie:v.fiscalSeries,seriesVerified:v.fiscalSeriesVerified===true},true);
      requireFiscal(result==='distinct',409,'Numeração existente ou série histórica não comprovada. Revisar.');
    }
    if(lock)requireFiscal(lock.data.ug===db.scope.ug&&lock.data.emitente===meta.emitente&&lock.data.numero===meta.numero,409,'Trava fiscal divergente.');
    requireFiscal(emp&&emp.data.id===input.empenho&&normalizeSupplierCnpj(emp.data.supplierCnpj)===meta.emitente,409,'Empenho ou fornecedor divergente.');
    const current=emp.data as Empenho;
    try{assertEmpenhoRevision(current,input.empenhoRevision);}catch{throw new FiscalError(409,'Revisão do empenho vencida. Atualize a conferência.');}
    requireFiscal(['Ativo','Urgente','Sem Movimentação'].includes(current.status)&&Array.isArray(current.items),409,'Empenho não elegível.');
    const source=meta.itens.map(i=>({descricao:i.description,unidade:i.unit,quantidade:i.quantity,precoUnitario:i.price,...(automaticDraft&&queued?.data.lastCorrection&&i.itemId?{itemId:i.itemId}:{})}));
    const eligible=input.channel==='import'||intakeSource?(await tx.list('empenhos')).map(d=>d.data as Empenho):[current];
    const result=intakeSource?conciliarEntradaFiscal({cnpj:meta.emitente,linhas:source},eligible,intakeSource.references):conciliar({cnpj:meta.emitente,linhas:source},eligible);
    requireFiscal(result.candidatos.some(c=>c.empenhoId===current.id&&c.situacao==='compativel'),409,'Vínculo do empenho exige revisão.');
    requireFiscal(result.resultado==='unico',409,'Itens, unidades, preços ou saldo exigem revisão.');
    const mapping=result.candidatos.find(c=>c.empenhoId===current.id)!.mapeamento,quantities=new Map<string,bigint>(),subtotals=new Map<string,bigint>();
    let total=BigInt(0);
    for(let i=0;i<meta.itens.length;i++){
      const line=meta.itens[i],map=mapping.find(m=>m.linha===i+1);
      requireFiscal(map&&(!line.itemId||line.itemId===map.itemId),409,'Mapeamento de item divergente.');
      const qty=exact(line.quantity),price=exact(line.price);
      // Same exact half-up cent rounding used by validarNotaPreparada. No tolerance
      // on unit prices or whole-document totals: only round the original line.
      const subtotal=roundFiscalLineCents(qty,price)*factor/BigInt(100);
      total+=subtotal;quantities.set(map.itemId,(quantities.get(map.itemId)||BigInt(0))+qty);
      subtotals.set(map.itemId,(subtotals.get(map.itemId)||BigInt(0))+subtotal);
    }
    requireFiscal(total===exact(meta.total),409,'Total da NF diverge da soma dos itens.');
    const invoiceItems=[...quantities].map(([itemId,quantity])=>{
      const item=current.items.find(i=>i.id===itemId)!;const price=exact(item.unitPrice);
      requireFiscal(exact(item.received)+quantity<=exact(item.quantity),409,'Saldo insuficiente.');
      return {itemId,quantity:num(quantity),unitPrice:num(price),subtotal:num(subtotals.get(itemId)!)};
    });
    const items=current.items.map(i=>({...i,received:num(exact(i.received)+(quantities.get(i.id)||BigInt(0)))}));
    const now=new Date().toISOString();
    const next=buildNextEmpenho({...current,items,status:items.every(i=>exact(i.received)>=exact(i.quantity))?'Encerrado':'Ativo',lastNFDaysAgo:0},current,db.scope.uid,now);
    const fiscalOrigin=intakeSource?intakeSource.origin:queued?.data.inputProvider==='drive-private-package'
      ? queued.data.origin==='gmail-pdf'?'gmail':queued.data.origin==='chat-pdf'?'chat':undefined
      : undefined;
    const invoice:Invoice={id:meta.numero,recordKey:key,empenhoId:current.id,supplier:current.supplier,supplierCnpj:meta.emitente,issueDate:meta.data,items:invoiceItems,totalValue:num(total),registeredAt:now,localizacaoAtual:'APROVISIONAMENTO',notaFiscalPdf:pdf,notaFiscalPdfVersions:[pdf],fiscalSeries:meta.serie,fiscalSeriesVerified:true,fiscalUg:db.scope.ug,fiscalFingerprint:hash,fiscalChannel:intakeSource?'import':input.channel,...(fiscalOrigin?{fiscalOrigin}:{}),...(intakeSource?{fiscalDriveService:true as const}:{})};
    tx.put(empPath,{...next,userId:db.scope.uid});
    tx.put(invoicePath,{...invoice,userId:db.scope.uid});
    tx.put(pdfLock,{ug:db.scope.ug,recordKey:key,hash:pdf.storage!.sha256});
    tx.put(lockPath,{...lock?.data,ug:db.scope.ug,emitente:meta.emitente,numero:meta.numero,updatedAt:now});
    if(queued)closePending(queued);
    for(const q of matching)closePending(q);
    if(beforeCommit)beforeCommit(); // injection only by direct test; never a request parameter
    return {state:'confirmada',invoice,empenho:next};
  },{retryContention:true});
}

// Handoff from reviewed PDF/photo input. Never changes balances. Reuses the same fiscal group lock,
// immutable PDF reservation and receipt fingerprint as the final confirmation.
export async function enqueueReviewedFiscal(db:FiscalFirestore,input:{metadata:unknown;pdf:InvoicePdfDocument;empenho:string;origin:'gmail-pdf'|'foto-pdf';xml?:unknown},verifyPdf:(pdf:InvoicePdfDocument)=>Promise<void>){
  requireFiscal(input&&['gmail-pdf','foto-pdf'].includes(input.origin)&&typeof input.empenho==='string',422,'Origem fiscal inválida.');
  const gatePath=db.path('settings','fiscalReceiptV2'),gate=gateData((await db.get(gatePath))?.data,db.scope.ug);
  const meta=fiscalMeta(input.metadata,gate),key=fiscalKey(meta),pdf=pdfValid(input.pdf,meta,gate,db.scope.workspace,input.empenho),hash=fingerprint(meta);
  const sha=pdf.storage!.sha256!,stagePath=db.path('fiscalPdfStaging',sha),lockPath=db.path('fiscalNumberLocks',fiscalNumberGroup(meta));
  const id=sha.slice(0,8)+'-'+sha.slice(8,12)+'-'+sha.slice(12,16)+'-'+sha.slice(16,20)+'-'+sha.slice(20,32);
  const queuePath=db.path('fiscalQueue',id),invoicePath=db.path('invoices',key);
  let xmlConflict=false;
  if(input.xml!==undefined){try{xmlConflict=fingerprint(fiscalMeta(input.xml,gate))!==hash;}catch{xmlConflict=true;}}
  await verifyPdf(pdf);
  return db.transaction(async tx=>{
    const [g,stage,lock,invoice,byHash]=await tx.getMany([gatePath,stagePath,lockPath,invoicePath,queuePath]);
    const [reset]=await tx.getMany([pendingResetPath(db,id)]);
    const nowGate=gateData(g?.data,db.scope.ug);
    requireFiscal(nowGate.recipientCnpj===gate.recipientCnpj&&nowGate.invoicesFolderId===gate.invoicesFolderId,409,'Configuração alterada.');
    requireFiscal(stage&&stage.data.recordKey===key&&stage.data.ug===db.scope.ug&&stage.data.empenho===input.empenho&&stage.data.objectKey===pdf.storage!.objectKey&&stage.data.size===pdf.size,409,'Reserva documental ausente.');
    if(lock)requireFiscal(lock.data.ug===db.scope.ug&&lock.data.emitente===meta.emitente&&lock.data.numero===meta.numero,409,'Trava fiscal divergente.');
    if(invoice&&invoice.data.fiscalFingerprint===hash&&!xmlConflict)return {state:'existente',recordKey:key};
    const queue=await tx.list('fiscalQueue');
    const conflicts=queue.filter(q=>q.data.ug===db.scope.ug&&!['confirmada','rejeitada'].includes(q.data.state)&&normalizeInvoiceNumber(q.data.metadata?.numero)===meta.numero&&classifyFiscalCollision(meta,{emitente:q.data.metadata?.emitente,numero:q.data.metadata?.numero,serie:q.data.metadata?.serie,seriesVerified:q.data.metadata?.seriesVerified},true)!=='distinct');
    const peer=byHash||conflicts.find(q=>fiscalIdentity(q.data.metadata)&&fiscalKey(fiscalIdentity(q.data.metadata)!)===key);
    const evidence={pdf,origin:input.origin,metadata:meta,...(input.xml!==undefined?{xml:input.xml}:{})};
    const review=!!invoice||xmlConflict||conflicts.some(q=>q.path!==peer?.path);
    const now=new Date().toISOString();
    if(peer){
      const same=peer.data.metadata&&fingerprint(fiscalMeta(peer.data.metadata,gate))===hash;
      const old=Array.isArray(peer.data.evidence)?peer.data.evidence:[{pdf:peer.data.pdf,origin:peer.data.origin,metadata:peer.data.metadata}];
      const duplicate=old.some((v:any)=>v?.pdf?.storage?.sha256===sha&&v.origin===input.origin&&JSON.stringify(v.metadata)===JSON.stringify(meta));
      if(duplicate&&!review&&same)return {state:peer.data.state,id:peer.path.split('/').at(-1),duplicate:true};
      requireFiscal(old.length<20||duplicate,409,'Limite de evidências da pendência; revisão necessária.');
      const state=review||!same||peer.data.state==='revisão manual'?'revisão manual':peer.data.state;
      // A confirmed/rejected row is never reopened silently. New disagreement requires explicit review.
      requireFiscal(!['confirmada','rejeitada'].includes(peer.data.state),409,'Pendência tratada; divergência exige revisão.');
      tx.put(peer.path,{...peer.data,state,revision:peer.data.revision+1,evidence:duplicate?old:[...old,evidence]});
      tx.put(lockPath,{...lock?.data,ug:db.scope.ug,emitente:meta.emitente,numero:meta.numero,updatedAt:now});
      return {state,id:peer.path.split('/').at(-1),duplicate};
    }
    const state=review?'revisão manual':'recebida';
    tx.put(queuePath,{ug:db.scope.ug,state,revision:(Number(reset?.data.lastRevision)||0)+1,origin:input.origin,metadata:meta,pdf,evidence:[evidence],createdAt:now});
    tx.put(lockPath,{...lock?.data,ug:db.scope.ug,emitente:meta.emitente,numero:meta.numero,updatedAt:now});
    return {state,id,duplicate:false};
  });
}
