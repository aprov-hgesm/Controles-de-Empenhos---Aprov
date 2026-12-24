import {PILOT_MEMBER_ID} from './domain.mjs';
export const DISCARDED_FICTIONAL='teste-ficticio-excluido';
// A founder may dismiss only the self-contained fixture, never a real NF copy.
// Preserve manifest, file refs, declarations and existing revocation evidence.
export function isDiscardableFictional(batch) {
 const manifest=batch?.manifest;
 return batch?.synthetic===true&&manifest?.realInvoiceTest!==true&&!batch.supersededBy&&
  !batch.commissionId&&Array.isArray(manifest?.documents)&&manifest.documents.length>0&&
  manifest.documents.every(d=>d?.snapshot?.nf==='TESTE-001'&&d.snapshot.ne==='TESTE-NE'&&!d.snapshot.sourceFingerprint)&&
  Array.isArray(manifest?.members)&&manifest.members.length===1&&manifest.members[0]?.memberId===PILOT_MEMBER_ID;
}
export function discardFictionalRecord(batch,uid,time) {
 if(!isDiscardableFictional(batch))return null;
 const memberStates={...batch.memberStates};
 for(const m of batch.manifest.members){
  const previous=memberStates[m.memberId]||{};
  memberStates[m.memberId]=previous.revokedAt?previous:{...previous,revokedAt:time,revocationReason:'Teste fictício excluído pelo fundador'};
 }
 return {...batch,memberStates,supersededBy:DISCARDED_FICTIONAL,discardedAt:time,discardedBy:uid};
}
