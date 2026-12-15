import {randomUUID} from 'node:crypto';
import type {Empenho,Invoice,InvoiceItem} from '../../types';
import {assertEmpenhoRevision,buildNextEmpenho} from '../../empenhoConcurrency';
import {buildInvoiceRecordKey,findInvoiceIdentityConflict,getInvoiceRecordKey,isValidSupplierCnpj,normalizeInvoiceNumber,normalizeSupplierCnpj} from '../../invoiceIdentity';
import {buildLegacyNsLockDocumentId,buildNsLockDocumentId,normalizeNsNumber,normalizeNsUg} from '../../nsIntegrity';
import {FiscalFirestore,FiscalError,requireFiscal,type Data,type Stored} from './fiscalFirestore';
import {gateData} from './fiscalReceipt';

const SCALE=BigInt(10000000000);
function decimal(v:unknown){const s=String(v);requireFiscal((typeof v==='number'||typeof v==='string')&&/^\d{1,15}(?:\.\d{1,10})?$/.test(s),422,'Valor ou quantidade inválida.');const [a,b='']=s.split('.');return BigInt(a+b.padEnd(10,'0'));}
function number(v:bigint){requireFiscal(v>=BigInt(0),409,'Saldo negativo.');const s=v.toString().padStart(11,'0'),n=Number(s.slice(0,-10)+'.'+s.slice(-10));requireFiscal(Number.isFinite(n)&&decimal(n)===v,422,'Precisão não suportada.');return n;}
function revision(e:Empenho,v:unknown){requireFiscal(v===undefined||Number.isSafeInteger(v),422,'Revisão inválida.');try{assertEmpenhoRevision(e,v as number|undefined);}catch{throw new FiscalError(409,'Empenho atualizado por outra sessão. Atualize a tela.');}}
const invoiceId=(d:Stored)=>d.path.split('/').at(-1)!;
function invoice(d:Stored):Invoice{return {...d.data,recordKey:invoiceId(d)} as Invoice;}
function group(i:Pick<Invoice,'supplierCnpj'|'id'>){const c=normalizeSupplierCnpj(i.supplierCnpj),n=normalizeInvoiceNumber(i.id);return c&&isValidSupplierCnpj(c)&&/^\d{1,9}$/.test(n)&&n!=='0'?{id:c+'_'+n,emitente:c,numero:n}:null;}
function nsId(i:Invoice){const n=normalizeNsNumber(i.numeroNS),u=normalizeNsUg(i.nsUg);if(!n)return '';const id=u?buildNsLockDocumentId(u,n):buildLegacyNsLockDocumentId(n);requireFiscal(id,409,'NS legada precisa de revisão antes de alterar esta NF.');return id;}
function validateNs(lock:Stored|null|undefined,old:Invoice){if(!lock)return;requireFiscal(lock.data.invoiceRecordKey===getInvoiceRecordKey(old)&&normalizeNsNumber(lock.data.numeroNS)===normalizeNsNumber(old.numeroNS)&&(!old.nsUg||normalizeNsUg(lock.data.ug)===normalizeNsUg(old.nsUg)),409,'A reserva da NS pertence a outro registro.');}
function storedEmp(row:Stored|null|undefined,id:string){requireFiscal(row&&row.data.id===id&&Array.isArray(row.data.items),409,'Empenho não localizado.');return row.data as Empenho;}
function quantityMap(items:unknown){requireFiscal(Array.isArray(items)&&items.length>0&&items.length<=500,422,'Informe os itens da NF.');const m=new Map<string,bigint>();for(const i of items){requireFiscal(i&&typeof i.itemId==='string'&&!m.has(i.itemId),422,'Item repetido ou inválido.');const q=decimal(i.quantity);requireFiscal(q>BigInt(0),422,'Quantidade inválida.');m.set(i.itemId,q);}return m;}
function adjust(e:Empenho,remove:Map<string,bigint>,add:Map<string,bigint>,uid:string,now:string){
 const ids=new Set(e.items.map(i=>i.id));requireFiscal(ids.size===e.items.length&&[...remove.keys(),...add.keys()].every(id=>ids.has(id)),409,'Item da NF não existe no empenho.');
 const items=e.items.map(i=>{const old=decimal(i.received),reverted=old-(remove.get(i.id)||BigInt(0)),next=reverted+(add.get(i.id)||BigInt(0));requireFiscal(reverted>=BigInt(0)&&next<=decimal(i.quantity),409,'Saldo insuficiente ou recebimento anterior inconsistente.');return {...i,received:number(next)};});
 return buildNextEmpenho({...e,items,status:items.every(i=>decimal(i.received)>=decimal(i.quantity))?'Encerrado':'Ativo',lastNFDaysAgo:add.size?0:1},e,uid,now);
}
function receiptItems(e:Empenho,q:Map<string,bigint>){let total=BigInt(0);const items:InvoiceItem[]=[];for(const [id,qty] of q){const item=e.items.find(i=>i.id===id);requireFiscal(item,409,'Item não localizado.');const price=decimal(item.unitPrice),raw=qty*price;requireFiscal(raw%SCALE===BigInt(0),422,'Subtotal fora da precisão segura.');const subtotal=raw/SCALE;total+=subtotal;items.push({itemId:id,quantity:number(qty),unitPrice:number(price),subtotal:number(subtotal)});}return {items,totalValue:number(total)};}
function lockData(db:FiscalFirestore,prior:Stored|null|undefined,g:NonNullable<ReturnType<typeof group>>,now:string,excluded?:string){if(prior)requireFiscal(prior.data.ug===db.scope.ug&&prior.data.emitente===g.emitente&&prior.data.numero===g.numero,409,'Trava fiscal divergente.');const list=Array.isArray(prior?.data.manualExclusions)?prior.data.manualExclusions:[];return {...prior?.data,ug:db.scope.ug,emitente:g.emitente,numero:g.numero,updatedAt:now,...(excluded?{manualExclusions:[...new Set([...list,excluded])]}:{})};}
function safeEdit(old:Invoice){requireFiscal(!old.warehouseIntegration,409,'NF integrada ao estoque: corrija pelo fluxo de estoque para preservar os movimentos.');}
const compact=(i:Invoice)=>({recordKey:getInvoiceRecordKey(i),invoiceId:i.id,empenhoId:i.empenhoId,supplierCnpj:normalizeSupplierCnpj(i.supplierCnpj)||null,numeroNS:normalizeNsNumber(i.numeroNS)||null,nsUg:normalizeNsUg(i.nsUg)||null,totalValue:i.totalValue,items:i.items});
function audit(db:FiscalFirestore,id:string,operation:string,entityId:string,before:Data,after:Data,metadata:Data){return {eventVersion:'emprovex_audit_v1',eventId:id,workspaceId:db.scope.workspace,ug:db.scope.ug,operation,source:'manual',entityType:operation==='invoice.bulk_delete'?'invoice_batch':'invoice',entityId,correlationId:id,actorUid:db.scope.uid,actorEmail:'aprov1hgesm@gmail.com',before,after,metadata};}

// Manual receipt is an authenticated server transaction, not a second ledger.
// Keep the old optional-PDF UX. Unknown series is conservative against every series of the same number.
export async function manualReceipt(db:FiscalFirestore,input:Data){
 const candidate=input?.invoice as Invoice, target=input?.targetEmpenho as Empenho, previous=input?.previousInvoiceRecordKey as string|undefined;
 requireFiscal(candidate&&target&&typeof candidate.id==='string'&&candidate.id.trim().length>0&&candidate.id.length<=100&&typeof candidate.issueDate==='string'&&(!candidate.issueDate||/^\d{4}-\d{2}-\d{2}$/.test(candidate.issueDate))&&candidate.empenhoId===target.id&&typeof target.id==='string'&&(previous===undefined||typeof previous==='string'),422,'Cadastro manual inválido.');
 const series=candidate.fiscalSeries;
 requireFiscal(previous!==undefined||series===undefined||typeof series==='string'&&/^\d{1,3}$/.test(series),422,'Série da NF-e inválida.');
 const quantities=quantityMap(candidate.items),auditId=randomUUID(),auditPath=db.path('auditEvents',auditId),gatePath=db.path('settings','fiscalReceiptV2'),targetPath=db.path('empenhos',target.id);
 return db.transaction(async tx=>{
  const [g,t,oldRow]=await tx.getMany([gatePath,targetPath,...(previous?[db.path('invoices',previous)]:[])]);
  gateData(g?.data,db.scope.ug);requireFiscal(!previous||oldRow,409,'NF original não localizada.');
  const old=oldRow?invoice(oldRow):null;if(old)safeEdit(old);
  const emp=storedEmp(t,target.id);revision(emp,target.revision);
  const cnpj=normalizeSupplierCnpj(emp.supplierCnpj);
  requireFiscal(!emp.supplierCnpj||isValidSupplierCnpj(cnpj),422,'CNPJ do empenho inválido.');
  requireFiscal(normalizeSupplierCnpj(candidate.supplierCnpj)===cnpj,409,'CNPJ do empenho foi alterado.');
  const verified=!!old?.fiscalFingerprint;
  if(verified)requireFiscal(old&&old.empenhoId===emp.id&&normalizeInvoiceNumber(old.id)===normalizeInvoiceNumber(candidate.id)&&normalizeSupplierCnpj(old.supplierCnpj)===cnpj,409,'Identidade ou vínculo de NF com PDF fiscal verificado exige revisão documental; não altere número ou NE nesta edição.');
  const key=verified?previous!:buildInvoiceRecordKey(cnpj,candidate.id)||previous||candidate.id.trim();
  const nextPath=db.path('invoices',key),oldEmpPath=old&&old.empenhoId!==emp.id?db.path('empenhos',old.empenhoId):null;
  const history=await tx.list('invoices');
  const conflict=verified?history.find(d=>invoiceId(d)!==previous&&normalizeInvoiceNumber(d.data.id)===normalizeInvoiceNumber(candidate.id)&&(!d.data.supplierCnpj||normalizeSupplierCnpj(d.data.supplierCnpj)===cnpj)&&(!d.data.fiscalSeriesVerified||d.data.fiscalSeries===old?.fiscalSeries)):findInvoiceIdentityConflict(history.map(invoice),cnpj,candidate.id,previous);
  requireFiscal(!conflict,409,'Já existe NF com esta identidade ou série histórica não comprovada.');
  const oldG=old?group(old):null,newG=group({id:candidate.id,supplierCnpj:cnpj});
  const oldNsId=old?nsId(old):'',nsPath=oldNsId?db.path('settings',oldNsId):null;
  const groupIds=[...new Set([oldG?.id,newG?.id].filter((x):x is string=>!!x))];
  const groupPaths=groupIds.map(id=>db.path('fiscalNumberLocks',id));
  const paths=[nextPath,auditPath,db.path('settings','empenhoDelete_'+emp.id),...(oldEmpPath?[oldEmpPath,db.path('settings','empenhoDelete_'+old!.empenhoId)]:[]),...(nsPath?[nsPath]:[]),...groupPaths];
  const rows=await tx.getMany(paths),byPath=new Map(paths.map((path,i)=>[path,rows[i]]));
  requireFiscal(!byPath.get(nextPath)||previous===key,409,'Identidade já cadastrada.');
  requireFiscal(!byPath.get(db.path('settings','empenhoDelete_'+emp.id))&&(!oldEmpPath||!byPath.get(db.path('settings','empenhoDelete_'+old!.empenhoId))),409,'Empenho em exclusão.');
  if(old&&nsPath){validateNs(byPath.get(nsPath),old);requireFiscal(normalizeNsNumber(candidate.numeroNS)===normalizeNsNumber(old.numeroNS)&&normalizeNsUg(candidate.nsUg)===normalizeNsUg(old.nsUg),409,'Altere a NS pelo campo específico.');requireFiscal(!oldNsId||old.nsUg||key===previous,409,'NF com NS legada sem UG exige revisão antes de trocar identidade.');}
  const now=new Date().toISOString(),remove=old?quantityMap(old.items):new Map<string,bigint>();
  const updatedTargetEmpenho=adjust(emp,oldEmpPath?new Map():remove,quantities,db.scope.uid,now);
  let updatedPreviousEmpenho:Empenho|undefined;
  if(oldEmpPath){const e=storedEmp(byPath.get(oldEmpPath),old!.empenhoId);revision(e,input.previousEmpenho?.revision);updatedPreviousEmpenho=adjust(e,remove,new Map(),db.scope.uid,now);}
  const updatedInvoice:Invoice={...(old||{}),id:verified?old!.id:candidate.id.trim(),recordKey:key,empenhoId:emp.id,supplier:emp.supplier,supplierCnpj:cnpj||undefined,...(!old&&series!==undefined?{fiscalSeries:String(Number(series)),fiscalSeriesVerified:false}:{}),issueDate:candidate.issueDate,...receiptItems(emp,quantities),registeredAt:old?.registeredAt||now,localizacaoAtual:old?.localizacaoAtual||(old?.tesourariaDate?'TESOURARIA':old?.comissaoDate?'COMISSAO':'APROVISIONAMENTO')};
  // Keep original metadata/PDF and the identity fingerprint. A manual quantity correction
  // is audited and never causes the original Gmail envelope to be applied again.
  tx.put(targetPath,{...updatedTargetEmpenho,userId:db.scope.uid});
  if(oldEmpPath&&updatedPreviousEmpenho)tx.put(oldEmpPath,{...updatedPreviousEmpenho,userId:db.scope.uid});
  tx.put(nextPath,{...updatedInvoice,userId:db.scope.uid});
  if(oldRow&&oldRow.path!==nextPath)tx.delete(oldRow.path);
  if(old&&nsPath&&(key!==previous||old.empenhoId!==emp.id||normalizeSupplierCnpj(old.supplierCnpj)!==cnpj)){
   requireFiscal(cnpj&&isValidSupplierCnpj(cnpj),409,'CNPJ inválido para preservar NS.');
   const lock=byPath.get(nsPath);if(lock)tx.put(nsPath,{...lock.data,invoiceRecordKey:key,invoiceId:updatedInvoice.id,empenhoId:emp.id,supplierCnpj:cnpj,updatedAt:now,updatedBy:db.scope.uid});
  }
  for(const id of groupIds){const path=db.path('fiscalNumberLocks',id),gr=newG?.id===id?newG:oldG!;tx.put(path,lockData(db,byPath.get(path),gr,now,oldG?.id===id&&newG?.id!==id?old?.fiscalSeriesVerified&&typeof old.fiscalSeries==='string'?old.fiscalSeries:'*':undefined));}
  tx.put(auditPath,audit(db,auditId,old?(key===previous?'invoice.receipt_edit':'invoice.identity_migrate'):'invoice.receipt',key,old?compact(old):{},compact(updatedInvoice),{manualLifecycle:true,previousRecordKey:previous||null}),true);
  return {updatedTargetEmpenho,updatedPreviousEmpenho,updatedInvoice};
 },{retryContention:true});
}

export async function manualDelete(db:FiscalFirestore,input:Data,bulk=false){
 const keys=(bulk?input?.invoiceRecordKeys:[input?.invoiceRecordKey]) as string[],expected=(bulk?input?.updatedEmpenhos:[input?.updatedEmpenho]) as Empenho[];
 requireFiscal(Array.isArray(keys)&&keys.length>0&&keys.length<=400&&keys.every(k=>typeof k==='string')&&new Set(keys).size===keys.length&&Array.isArray(expected),422,'Exclusão inválida ou acima do limite.');
 const id=randomUUID(),auditPath=db.path('auditEvents',id),gatePath=db.path('settings','fiscalReceiptV2');
 return db.transaction(async tx=>{
  const [gate,...rows]=await tx.getMany([gatePath,...keys.map(k=>db.path('invoices',k))]);gateData(gate?.data,db.scope.ug);
  requireFiscal(rows.every(Boolean),409,'NF alterada ou já excluída.');
  const invoices=rows.map(r=>invoice(r!));invoices.forEach(safeEdit);
  const empIds=[...new Set(invoices.map(i=>i.empenhoId))],nsIds=[...new Set(invoices.map(nsId).filter(Boolean))];
  const groups=new Map<string,{g:NonNullable<ReturnType<typeof group>>;excluded:Set<string>}>();
  for(const i of invoices){const g=group(i);if(!g)continue;const v=groups.get(g.id)||{g,excluded:new Set<string>()};v.excluded.add(i.fiscalSeriesVerified&&typeof i.fiscalSeries==='string'?i.fiscalSeries:'*');groups.set(g.id,v);}
  const paths=[auditPath,...empIds.flatMap(e=>[db.path('empenhos',e),db.path('settings','empenhoDelete_'+e)]),...nsIds.map(n=>db.path('settings',n)),...[...groups.keys()].map(g=>db.path('fiscalNumberLocks',g))];
  requireFiscal(keys.length+empIds.length+nsIds.length+groups.size+1<=450,422,'Exclusão em lote excede o limite seguro.');
  const docs=await tx.getMany(paths),byPath=new Map(paths.map((p,i)=>[p,docs[i]])),now=new Date().toISOString();
  const updatedEmpenhos=empIds.map(e=>{const path=db.path('empenhos',e),emp=storedEmp(byPath.get(path),e),observed=expected.find((x:Empenho)=>x?.id===e);requireFiscal(observed&&!byPath.get(db.path('settings','empenhoDelete_'+e)),409,'Empenho ausente ou em exclusão.');revision(emp,observed.revision);const remove=new Map<string,bigint>();for(const i of invoices.filter(n=>n.empenhoId===e))for(const [item,q] of quantityMap(i.items))remove.set(item,(remove.get(item)||BigInt(0))+q);return adjust(emp,remove,new Map(),db.scope.uid,now);});
  for(const i of invoices){const n=nsId(i);if(n)validateNs(byPath.get(db.path('settings',n)),i);}
  for(const e of updatedEmpenhos)tx.put(db.path('empenhos',e.id),{...e,userId:db.scope.uid});
  for(const r of rows)tx.delete(r!.path);
  for(const n of nsIds){const path=db.path('settings',n);if(byPath.get(path))tx.delete(path);}
  for(const [id,{g,excluded}] of groups){const path=db.path('fiscalNumberLocks',id),prior=byPath.get(path);const data=lockData(db,prior,g,now);tx.put(path,{...data,manualExclusions:[...new Set([...(data.manualExclusions||[]),...excluded])]});}
  tx.put(auditPath,audit(db,id,bulk?'invoice.bulk_delete':'invoice.delete',bulk?id:keys[0],{recordKeys:keys,invoices:invoices.map(i=>({recordKey:getInvoiceRecordKey(i),empenhoId:i.empenhoId,numeroNS:normalizeNsNumber(i.numeroNS)||null,totalValue:i.totalValue}))},{deletedCount:keys.length},{manualLifecycle:true,automaticReplayBlocked:true}),true);
  return bulk?{updatedEmpenhos}:{updatedEmpenho:updatedEmpenhos[0]};
 },{retryContention:true});
}
