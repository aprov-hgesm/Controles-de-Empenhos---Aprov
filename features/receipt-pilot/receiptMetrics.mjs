// Operational totals count actual invoice records, not the number of remessas or fictitious fixtures.
export function receiptMetrics(batches,official=false){
 const active=batches.filter(b=>!b.supersededBy);
 const real=active.filter(b=>b.synthetic===false||(!official&&b.realInvoiceTest===true));
 const reserved=new Set(active.filter(b=>b.synthetic===false||b.realInvoiceTest===true).flatMap(b=>b.documents.map(d=>d.invoiceId).filter(id=>typeof id==='string'&&id.length>0)));
 const issued=new Set(real.filter(b=>b.dispatched===true||b.linksIssued===true||(b.linksIssued===undefined&&b.members.some(m=>m.inviteEmail||m.time))).flatMap(b=>b.documents.map(d=>d.invoiceId).filter(id=>typeof id==='string'&&id.length>0)));
 const members=real.flatMap(b=>b.members).filter(m=>!m.revokedAt);
 return {reserved,issued,activeNFCount:new Set(real.flatMap(b=>b.documents.map(d=>d.invoiceId).filter(id=>typeof id==='string'&&id.length>0))).size,realRemittanceCount:real.length,fictionCount:active.length-real.length,
  signed:members.filter(m=>m.time).length,archived:members.filter(m=>['archived','pending-review','validated'].includes(m.govStatus)).length};
}
