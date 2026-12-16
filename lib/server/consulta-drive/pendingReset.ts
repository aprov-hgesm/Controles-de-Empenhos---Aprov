import {createHash,randomUUID} from 'node:crypto';
import {FiscalFirestore,type Data} from './fiscalFirestore';
import {gateData} from './fiscalReceipt';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
export function legacyPackageQueueId(packageId:string){const h=hash('d5:'+packageId);return [h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20,32)].join('-');}
export const pendingResetPath=(db:FiscalFirestore,id:string)=>db.path('integrationRequests','fiscal-reset-'+id);
export const packageResetPath=(db:FiscalFirestore,id:string)=>db.path('integrationRequests','fiscal-discard-'+hash(id));
export const discardedPackageMessage='Pacote anterior descartado pelo operador. Envie um novo pacote para cadastrar.';
const hashes=(data:Data)=>[data.inputSha,data.pdf?.storage?.sha256,...(Array.isArray(data.evidence)?data.evidence.map((e:Data)=>e.pdf?.storage?.sha256):[])].filter((h):h is string=>typeof h==='string'&&/^[a-f0-9]{64}$/.test(h));
const objects=(data:Data)=>[data.definitiveFileId,data.pdf?.storage?.objectKey,...(Array.isArray(data.evidence)?data.evidence.map((e:Data)=>e.pdf?.storage?.objectKey):[])].filter((v):v is string=>typeof v==='string'&&!!v);
export async function discardPending(db:FiscalFirestore,id:string,revision:number){
 const path=db.path('fiscalQueue',id),resetPath=pendingResetPath(db,id),auditId=randomUUID(),auditPath=db.path('auditEvents',auditId);
 return db.transaction(async tx=>{
  const [gate,q,prior]=await tx.getMany([db.path('settings','fiscalReceiptV2'),path,resetPath,auditPath]);
  gateData(gate?.data,db.scope.ug);
  if(!q||q.data.ug!==db.scope.ug||q.data.revision!==revision||q.data.state==='confirmada'||q.data.recordKey)return false;
  const row=q.data,packageId=typeof row.inputPackageId==='string'?row.inputPackageId:null;
  const pkgPath=packageId?packageResetPath(db,packageId):null;
  if(pkgPath)await tx.getMany([pkgPath]);
  const digests=[...new Set(hashes(row))],refs=objects(row),stages=digests.map(h=>db.path('fiscalPdfStaging',h)),locks=digests.map(h=>db.path('fiscalPdfLocks',h));
  const docs=await tx.getMany([...stages,...locks]);
  const peers=digests.length?await tx.list('fiscalQueue'):[];
  const invoices=digests.length?await tx.list('invoices'):[];
  const release=stages.filter((_,n)=>{
   const st=docs[n],owner=docs[n+stages.length];
   return !!st&&!owner&&st.data.ug===db.scope.ug&&st.data.hash===digests[n]&&refs.includes(st.data.objectKey)&&
    !peers.some(peer=>peer.path!==path&&(hashes(peer.data).includes(digests[n])||objects(peer.data).includes(st.data.objectKey)))&&
    !invoices.some(inv=>inv.path.endsWith('/'+st.data.recordKey)||[inv.data.notaFiscalPdf,...(Array.isArray(inv.data.notaFiscalPdfVersions)?inv.data.notaFiscalPdfVersions:[])].some(pdf=>pdf?.storage?.sha256===digests[n]||pdf?.storage?.objectKey===st.data.objectKey));
  });
  const now=new Date().toISOString();
  tx.put(resetPath,{ug:db.scope.ug,lastRevision:Math.max(revision,Number(prior?.data.lastRevision)||0),legacyPackageDiscard:row.automaticException===true&&!packageId&&!digests.length,updatedAt:now});
  if(pkgPath)tx.put(pkgPath,{ug:db.scope.ug,queueId:id,discardedAt:now});
  tx.put(auditPath,{eventVersion:'emprovex_audit_v1',eventId:auditId,workspaceId:db.scope.workspace,ug:db.scope.ug,operation:'fiscal.pending_discard',source:'manual',entityType:'fiscal_pending',entityId:id,correlationId:auditId,actorUid:db.scope.uid,before:{state:row.state,revision,numero:row.metadata?.numero||'',emitente:row.metadata?.emitente||'',serie:row.metadata?.serie||'',packageId,hashes:digests,originalFileId:row.inputFileId||null,definitiveFileId:row.definitiveFileId||null},after:{removed:true,releasedReservations:release.length},metadata:{noFinancialMutation:true},createdAt:now},true);
  for(const st of release)tx.delete(st);
  tx.delete(path);
  return true;
 },{retryContention:true});
}
