// Test data only, hard fail before any network unless local demo project and fixed ports.
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {jsPDF} from 'jspdf';
export const supplier='11111111000191',recipient='22222222000191';
function guard(){
 assert.equal(process.env.GOOGLE_CLOUD_PROJECT||process.env.GCLOUD_PROJECT,'demo-emprovex-security');
 assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
 assert.match(process.env.FIREBASE_AUTH_EMULATOR_HOST||'',/^(127\.0\.0\.1|localhost):9099$/);
}
const base='http://127.0.0.1:8080/v1/projects/demo-emprovex-security/databases/(default)/documents/';
const wire=v=>v===null?{nullValue:null}:typeof v==='string'?{stringValue:v}:typeof v==='boolean'?{booleanValue:v}:typeof v==='number'?Number.isSafeInteger(v)?{integerValue:String(v)}:{doubleValue:v}:Array.isArray(v)?{arrayValue:{values:v.map(wire)}}:{mapValue:{fields:fields(v)}};
const fields=v=>Object.fromEntries(Object.entries(v).filter(([,x])=>x!==undefined).map(([k,x])=>[k,wire(x)]));
function path(scope,c,id){return 'workspaces/'+scope.workspace+'/'+c+'/'+id;}
export async function seed(scope,c,id,data){
 guard();const r=await fetch(base+path(scope,c,id),{method:'PATCH',headers:{Authorization:'Bearer owner','Content-Type':'application/json'},body:JSON.stringify({fields:fields(data)})});
 assert.equal(r.status,200,'seed '+c+'/'+id);return r.json();
}
export async function read(scope,c,id){
 guard();const r=await fetch(base+path(scope,c,id),{headers:{Authorization:'Bearer owner'}});if(r.status===404)return null;
 assert.equal(r.status,200);return r.json();
}
export async function remove(scope,c,id){guard();const r=await fetch(base+path(scope,c,id),{method:'DELETE',headers:{Authorization:'Bearer owner'}});assert.ok(r.ok||r.status===404);}
export const folder='fiscal-private-demo';
export async function gate(scope){return seed(scope,'settings','fiscalReceiptV2',{enabled:true,ug:scope.ug,recipientCnpj:recipient,invoicesFolderId:folder});}
export function metadata(number,description,series='1',qty='2',price='5',total='10.00'){return {emitente:supplier,destinatario:recipient,serie:series,numero:number,data:'2026-01-01',total,seriesVerified:true,reviewed:true,itens:[{description,unit:'UN',quantity:qty,price,itemId:'A'}]};}
export async function scenario(scope,number,label,{available=3,series='1',origin='gmail-pdf',queue=true,qty='2',price='5',total='10.00',staging=true,unit='UN',empenhoId}={}){
 const empenho=empenhoId||'2026NEPRISMA'+label,description='ITEM FISCAL '+label,pdfId='pdf-'+label+'-'+number+'-'+series;
 const meta=metadata(number,description,series,qty,price,total);meta.itens[0].unit=unit;
 const doc=new jsPDF();doc.text(['DANFE SINTETICO', 'EMITENTE CNPJ: '+supplier,'DESTINATARIO CNPJ: '+recipient,'SERIE: '+series,'NUMERO: '+number,'EMISSAO: 01/01/2026','TOTAL DA NF-E: '+total,'ITEM: '+description+' | '+unit+' | '+qty+' | '+price+' | '+total],20,20);
 const bytes=Buffer.from(doc.output('arraybuffer')),hash=createHash('sha256').update(bytes).digest('hex');
 const pdf={id:pdfId,pathname:'google-drive/'+scope.workspace+'/notas-fiscais/'+empenho+'/'+number+'/'+pdfId,originalName:pdfId+'.pdf',contentType:'application/pdf',size:bytes.length,uploadedAt:'2026-01-01T00:00:00Z',uploadedBy:scope.uid,empenhoId:empenho,invoiceId:number,storage:{provider:'google-drive',status:'active',workspaceId:scope.workspace,folderKey:folder,objectKey:pdfId,sha256:hash}};
 const metadataDrive={id:pdfId,mimeType:'application/pdf',size:String(bytes.length),trashed:false,parents:[folder],appProperties:{ownerApp:'EMPROVEX',emprovexWorkspaceId:scope.workspace,emprovexDocumentType:'invoice',emprovexInvoiceId:number,emprovexEmpenhoId:empenho.toUpperCase()},permissions:[{type:'user'}]};
 await seed(scope,'fiscalTestPdf',pdfId,{metadata:metadataDrive,base64:bytes.toString('base64')});
 if(staging)await seed(scope,'fiscalPdfStaging',hash,{recordKey:'nf_'+supplier+'_'+series+'_'+number,empenho,ug:scope.ug,folderKey:folder,objectKey:pdfId,hash,size:bytes.length});
 await seed(scope,'empenhos',empenho,{id:empenho,supplier:'Fornecedor fictício',supplierCnpj:supplier,description,date:'2026-01-01',status:'Ativo',revision:1,items:[{id:'A',name:description,unit,quantity:available,received:0,unitPrice:Number(price)}],userId:scope.uid,updatedBy:scope.uid});
 const queueId='00000000-0000-4000-8000-'+number.padStart(12,'0');
 if(queue)await seed(scope,'fiscalQueue',queueId,{ug:scope.ug,state:'recebida',revision:1,origin,metadata:meta,pdf});
 const manual={channel:'manual',empenho,empenhoRevision:1,metadata:meta,pdf};
 const imported={channel:'import',empenho,empenhoRevision:1,queueId,revision:1};
 return {empenho,description,pdf,bytes,meta,queueId,manual,imported,key:'nf_'+supplier+'_'+series+'_'+number};
}
