import type { Invoice,InvoicePdfDocument } from '../../types';
import { invoicePdfDownload } from './invoicePdfDownload';
import { FiscalFirestore,requireFiscal,fiscalEmulator } from './fiscalFirestore';
export function fiscalStorage(db:FiscalFirestore,request:Request){
  if(fiscalEmulator()){
    // Provider simulation only; document metadata/bytes reside in the local Firestore emulator.
    // This path is impossible in deployed production, even with a forged header.
    return {
      async metadata(id:string){const doc=await db.get(db.path('fiscalTestPdf',id));return doc?.data.metadata||null;},
      async bytes(id:string){const doc=await db.get(db.path('fiscalTestPdf',id));return typeof doc?.data.base64==='string'?new Response(new Uint8Array(Buffer.from(doc.data.base64,'base64'))):new Response(null,{status:404});}
    };
  }
  const token=request.headers.get('x-emprovex-drive-token')||'';
  requireFiscal(/^[A-Za-z0-9._~-]{10,4096}$/.test(token),401,'Reconecte o Drive do setor.');
  const drive=(id:string,query:string)=>fetch('https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(id)+'?'+query,{headers:{Authorization:'Bearer '+token},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)});
  return {
    async metadata(id:string){const r=await drive(id,'fields=id,mimeType,size,trashed,parents,appProperties,permissions(type)');requireFiscal(r.ok,503,'Metadados do PDF indisponíveis.');return r.json();},
    bytes:(id:string)=>drive(id,'alt=media')
  };
}
export async function registeredFiscalPdf(db:FiscalFirestore,request:Request,invoice?:Invoice){
  const storage=fiscalStorage(db,request);
  return invoicePdfDownload(request,{
    authorize:async()=>db.scope,
    async readInvoice(scope,key){
      const found=invoice||((await db.get(db.path('invoices',key)))?.data as Invoice|undefined);
      if(!found||found.fiscalUg!==scope.ug)return null;
      return found;
    },...storage
  });
}
export async function verifyDefinitivePdf(db:FiscalFirestore,request:Request,pdf:InvoicePdfDocument){
  const probe={id:pdf.invoiceId,recordKey:'pdf-check',empenhoId:pdf.empenhoId,notaFiscalPdf:pdf,fiscalUg:db.scope.ug} as Invoice;
  const syntheticRequest=new Request('http://localhost/fiscal-pdf',{method:'POST',headers:request.headers,body:JSON.stringify({recordKey:'pdf-check'})});
  const response=await registeredFiscalPdf(db,syntheticRequest,probe);
  requireFiscal(response.ok,response.status,'PDF definitivo indisponível, divergente ou fora da UG.');
}
