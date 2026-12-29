// Operational dispatch is separate from the sealed document manifest. Old remessas
// with invitation hashes or recorded signatures already had their links issued.
export function receiptLinksIssued(batch){
 if(batch.manifest?.signatureFlow==='gov-direct')return false;
 return Boolean(batch.firstInvitedAt||Object.values(batch.memberStates||{}).some(s=>s?.inviteHash||s?.time));
}
export const receiptDispatched=batch=>receiptLinksIssued(batch)||Boolean(batch.directDispatchedAt);
export function planReceiptDispatch({synthetic,realInvoiceTest,alreadyIssued,location}){
 if(alreadyIssued||(synthetic&&!realInvoiceTest))return 'none';
 if(synthetic)return location==='APROVISIONAMENTO'?'overlay':'invalid';
 if(location==='APROVISIONAMENTO')return 'move';
 if(location==='COMISSAO')return 'preserve';
 return 'invalid';
}

// Even previously-issued expired links rule out an unissued cancellation.
export function mayCancelUnissuedReceipt(batch){
 return batch?.synthetic===false&&!batch.supersededBy&&!receiptDispatched(batch)&&Object.values(batch.memberStates||{}).every(s=>!s?.time&&!s?.signatureHash&&!s?.inviteHash&&!s?.inviteEmail&&!s?.declarationReady);
}
