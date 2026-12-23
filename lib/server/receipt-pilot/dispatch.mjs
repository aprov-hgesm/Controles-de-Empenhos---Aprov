// Operational dispatch is separate from the sealed document manifest. Old remessas
// with invitation hashes or recorded signatures already had their links issued.
export function receiptLinksIssued(batch){
 return Boolean(batch.firstInvitedAt||Object.values(batch.memberStates||{}).some(s=>s?.inviteHash||s?.time));
}
export function planReceiptDispatch({synthetic,realInvoiceTest,alreadyIssued,location}){
 if(alreadyIssued||(synthetic&&!realInvoiceTest))return 'none';
 if(synthetic)return location==='APROVISIONAMENTO'?'overlay':'invalid';
 if(location==='APROVISIONAMENTO')return 'move';
 if(location==='COMISSAO')return 'preserve';
 return 'invalid';
}
