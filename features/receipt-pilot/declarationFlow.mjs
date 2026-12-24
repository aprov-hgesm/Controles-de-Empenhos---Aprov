// Decisions based on the already loaded, authenticated signature view.
// This is only scheduling/presentation: the server validates each mutation.
export function planReceiptAuxiliary(view){
 const members=view?.members||[],signature=view?.signature;
 return {
  sendReceipt:!!signature&&signature.receiptStatus==='pending',
  materializeFinal:!!signature&&signature.pdfStatus!=='ready'&&members.length>0&&members.every(m=>m.time&&!m.revokedAt),
 };
}
