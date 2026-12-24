// Closed test batches retain audit evidence, but cannot reserve or move live NFs.
export function groupRemittances(batches,official=false) {
 const ordered=[...batches].sort((a,b)=>b.createdAt-a.createdAt);
 const history=ordered.filter(b=>(!!b.supersededBy||official&&b.synthetic)&&b.supersededBy!=='teste-ficticio-excluido');
 const active=ordered.filter(b=>!b.supersededBy&&((!official&&b.realInvoiceTest===true)||b.synthetic===false));
 const complete=active.filter(b=>b.members.length>0&&b.members.every(m=>!m.revokedAt&&!!m.time&&['archived','pending-review','validated'].includes(m.govStatus)));
 const fictional=ordered.filter(b=>!b.supersededBy&&b.synthetic===true&&!b.realInvoiceTest);
 const realTests=ordered.filter(b=>!b.supersededBy).filter(b=>b.synthetic===true&&b.realInvoiceTest===true);
 const testInvoiceIds=new Set(realTests.flatMap(b=>b.documents.map(d=>d.invoiceId).filter(id=>typeof id==='string'&&id.length>0)));
 return {active,complete,history,fictional,realTests,testInvoiceIds};
}
