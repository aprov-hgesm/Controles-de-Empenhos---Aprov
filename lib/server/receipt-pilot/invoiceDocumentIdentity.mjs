// Immutable content identity for a receipt, excluding mutable queue, balance and payment bookkeeping.
import {createHash} from 'node:crypto';
import {canonicalJson} from './domain.mjs';
const ref=d=>d?{id:d.id??null,path:d.pathname??null,size:d.size??null,sha:d.storage?.sha256??null,object:d.storage?.objectKey??null}:null;
export function receiptSourceFingerprint(invoice,empenho){
 const source={nf:invoice.id,ne:invoice.empenhoId,series:invoice.fiscalSeries??null,supplier:invoice.supplier??null,cnpj:invoice.supplierCnpj??null,
  issueDate:invoice.issueDate,total:invoice.totalValue,tr:invoice.termoNumero??null,trDate:invoice.termoEmissaoDate??null,
  items:invoice.items.map(i=>({id:i.itemId,quantity:i.quantity,subtotal:i.subtotal,neItem:(()=>{const item=empenho.items.find(x=>x.id===i.itemId);return item?{name:item.name,unit:item.unit,code:item.itemCompraNumber??null,price:item.unitPrice}:null;})()})),
  neDate:empenho.date??null,neSupplier:empenho.supplier??null,neCnpj:empenho.supplierCnpj??null,
  neTotal:empenho.items.reduce((sum,item)=>sum+item.quantity*item.unitPrice,0),
  sourceDocs:[ref(empenho.notaEmpenhoPdf),ref(invoice.notaFiscalPdf),ref(invoice.espelhoNotaFiscalPdf),ref(invoice.certificadoAutenticidadePdf),...(invoice.outrosDocumentosPdf||[]).map(ref)]};
 return createHash('sha256').update(canonicalJson(source)).digest('hex');
}
export function deriveInvoiceReceiptStatus(states,outcomes,pdfReady,synthetic){
 const active=states.map((s,i)=>({s,outcome:outcomes[i]})).filter(({s})=>s.time&&!s.revokedAt);
 const count=active.length,govArchived=active.filter(({s})=>['archived','validated','pending-review'].includes(s.govStatus)).length;
 const allSigned=states.length>0&&count===states.length;
 const hasException=active.some(({outcome})=>outcome==='returned'||outcome==='reservation');
 const allConfirmed=allSigned&&active.every(({outcome})=>outcome==='confirmed');
 return {signed:count,totalMembers:states.length,pdfReady,govArchived,allSigned,allConfirmed,hasException,synthetic,
  lastSignedAt:Math.max(0,...active.map(({s})=>s.time)),
  // Never treat a visual signature alone, or a synthetic test, as readiness for the SPED.
  allDeclarations:allSigned&&govArchived===states.length};
}
