// Operational totals count actual invoice records, not the number of remessas or fictitious fixtures.
export function receiptMetrics(batches){
 const active=batches.filter(b=>!b.supersededBy);
 const real=active.filter(b=>b.realInvoiceTest===true||b.synthetic===false);
 const reserved=new Set(real.flatMap(b=>b.documents.map(d=>d.invoiceId).filter(id=>typeof id==='string'&&id.length>0)));
 const members=real.flatMap(b=>b.members).filter(m=>!m.revokedAt);
 return {reserved,activeNFCount:reserved.size,realRemittanceCount:real.length,fictionCount:active.length-real.length,
  signed:members.filter(m=>m.time).length,archived:members.filter(m=>['archived','pending-review','validated'].includes(m.govStatus)).length};
}
