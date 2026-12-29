// Read-only, allowlisted projection for the founder's private operational backup.
// It is deliberately NOT a restorable collection, credential export or signature evidence.
import {createHash} from 'node:crypto';
import {canonicalJson,PILOT_WORKSPACE_ID,PILOT_UG,validReceiptPurpose,officialManifest,directGov} from './domain.mjs';
import {designationBindingMatches,designationKey} from './designations.mjs';
import {receiptPdfRevision} from './pdfRevision.mjs';
import {receiptLinksIssued,receiptDispatched} from './dispatch.mjs';

const sha=v=>createHash('sha256').update(v).digest('hex');
const str=v=>typeof v==='string'?v.slice(0,300):null;
const time=v=>typeof v==='number'&&Number.isFinite(v)&&v>0?new Date(v).toISOString():null;
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const status=(v,allowed,fallback)=>allowed.includes(v)?v:fallback;
export const isReceiptProgressScope=(workspace,ug)=>workspace===PILOT_WORKSPACE_ID&&ug===PILOT_UG;
export function unavailableReceiptProgress(now=new Date()){
 return {schemaVersion:1,status:'unavailable',generatedAt:now.toISOString(),scope:{workspaceId:PILOT_WORKSPACE_ID,ug:PILOT_UG},authority:'consulta-somente-leitura',remittances:[]};
}
export async function projectReceiptProgress(rows,read,now=new Date()){
 const cached=new Map();
 const readOnce=(path)=>{if(!/^(comissoes|receiptPilotDesignations)\/[A-Za-z0-9_-]{1,100}$/.test(path))throw Error('PROGRESS_SOURCE_INVALID');if(!cached.has(path))cached.set(path,Promise.resolve().then(()=>read(path)));return cached.get(path);};
 const remittances=[];
 for(const row of rows){
  const b=row.data,m=b?.manifest;
  if(!m||m.workspaceId!==PILOT_WORKSPACE_ID||m.ug!==PILOT_UG||!validReceiptPurpose(b)||!Array.isArray(m.members)||!Array.isArray(m.documents)||b.manifestHash!==sha(canonicalJson(m))||row.id!==m.batchId)throw new Error('PROGRESS_SOURCE_INVALID');
  const closed=!!b.supersededBy, states=b.memberStates||{},binding=m.designationBinding;
  let designationState=closed?'historical':binding?'current':'legacy-unbound';
  if(!closed&&binding){
   const c=(await readOnce('comissoes/'+binding.commissionId))?.data;
   const meta=c&&!directGov(b)?await readOnce('receiptPilotDesignations/'+designationKey(c)):null;
   if(!designationBindingMatches(binding,c,meta,m.members,officialManifest(b)))designationState='changed';
  }
  const revision=receiptPdfRevision(m.members,states,{rendererVersion:b.pdfRendererVersion,synthetic:b.synthetic===true,official:officialManifest(b),closed});
  const members=m.members.map((member,i)=>{
   const s=states[member.memberId]||{},signed=!!time(s.time)&&hash(s.signatureHash);
   const linkIssued=!directGov(b)&&(hash(s.inviteHash)||!!s.time);
   const invitationStatus=!linkIssued?'not-issued':closed||s.revokedAt?'revoked':designationState==='changed'?'designation-changed':s.inviteExpiresAt&&s.inviteExpiresAt<=now.getTime()?'expired':'issued';
   const govStatus=signed||directGov(b)&&s.declarationReady?status(s.govStatus,['pending','archived','pending-review','validated','rejected'],'pending'):'not-started';
   return {slot:i+1,name:str(member.name),role:str(member.role),linkStatus:invitationStatus,linkExpiresAt:time(s.inviteExpiresAt),
    signatureStatus:s.revokedAt?'revoked':signed?'signed':s.time?'unknown':'pending',signedAt:time(s.time),
    declarationReady:s.declarationReady===true,govStatus,receiptStatus:status(s.receiptStatus,['pending','sending','sent','review','unavailable'],'not-started')};
  });
  const documents=m.documents.map(d=>({invoiceRecordKey:str(d.invoiceId),nf:str(d.snapshot?.nf),ne:str(d.snapshot?.ne),supplier:str(d.snapshot?.supplier),consolidatedStatus:(b.discardedReceiptTerms||[]).includes(d.termId)?'discarded':b.fileRefs?.[d.termId]?.revision===revision?'current':'pending'}));
  remittances.push({id:str(m.batchId),version:m.version,commissionId:str(b.commissionId),mode:b.synthetic===true?(m.realInvoiceTest?'real-invoice-homologation':'fictional-homologation'):'institutional',state:closed?'closed':'active',createdAt:time(b.createdAt),closedAt:time(b.cancelledAt||b.supersededAt),signatureFlow:directGov(b)?'gov-direct':'google-link',dispatched:receiptDispatched(b),directDispatchedAt:time(b.directDispatchedAt),linksIssued:receiptLinksIssued(b),firstLinksIssuedAt:time(b.firstInvitedAt),designationState,documents,members});
 }
 return {schemaVersion:1,status:'complete',generatedAt:now.toISOString(),scope:{workspaceId:PILOT_WORKSPACE_ID,ug:PILOT_UG},authority:'consulta-somente-leitura',remittances:remittances.sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)))};
}
