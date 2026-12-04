import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {registerHooks} from 'node:module';
const hooks=registerHooks({resolve(id,ctx,next){return next(id==='../../pdfSecurity'&&ctx.parentURL?.endsWith('/invoicePdfDownload.ts')?id+'.ts':id,ctx);}});
const {invoicePdfDownload}=await import('../../lib/server/consulta-drive/invoicePdfDownload.ts').finally(()=>hooks.deregister());
const bytes=Buffer.from('%PDF-1.4\nsintetico\n%%EOF'),sha256=createHash('sha256').update(bytes).digest('hex');
function setup(){
 const scope={workspace:'ug-teste',ug:'000001'};
 const doc={invoiceId:'123',empenhoId:'NE-A',size:bytes.length,storage:{provider:'google-drive',status:'active',workspaceId:scope.workspace,folderKey:'private-folder',objectKey:'pdf-id',sha256}};
 const invoice={id:'123',recordKey:'nf-sintetica',empenhoId:'NE-A',notaFiscalPdf:doc};
 const meta={id:'pdf-id',mimeType:'application/pdf',size:String(bytes.length),trashed:false,parents:['private-folder'],appProperties:{ownerApp:'EMPROVEX',emprovexWorkspaceId:scope.workspace,emprovexDocumentType:'invoice',emprovexInvoiceId:'123',emprovexEmpenhoId:'NE-A'},permissions:[{type:'user'}]};
 let reads=0,downloads=0;
 const deps={authorize:async()=>scope,readInvoice:async(s,k)=>{reads++;assert.equal(s,scope);return k===invoice.recordKey?invoice:null;},metadata:async()=>meta,bytes:async()=>{downloads++;return new Response(bytes);}};
 const call=(overrides={},body={recordKey:invoice.recordKey})=>invoicePdfDownload(new Request('http://localhost/api/notas-fiscais/baixar-pdf',{method:'POST',body:JSON.stringify(body)}),{...deps,...overrides});
 return {call,scope,doc,meta,invoice,reads:()=>reads,downloads:()=>downloads};
}
test('PDF registrado: arquivo íntegro em resposta privada, sem link público',async()=>{
 const s=setup();const res=await s.call();assert.equal(res.status,200);assert.equal(res.headers.get('cache-control'),'private, no-store');
 assert.equal(res.headers.get('content-disposition'),'attachment; filename="nota-fiscal.pdf"');
 assert.deepEqual(Buffer.from(await res.arrayBuffer()),bytes);
});
test('escopo, nota ausente, PDF público, hash e tamanho divergentes',async()=>{
 const s=setup();assert.equal((await s.call({authorize:async()=>{throw Error('negado');}})).status,503);assert.equal(s.reads(),0);
 assert.equal((await s.call({authorize:async()=>({...s.scope,ug:''})})).status,403);assert.equal(s.reads(),0);
 assert.equal((await s.call({}, {recordKey:'outra'})).status,404);
 assert.equal((await s.call({}, {recordKey:'../fora'})).status,400);
 s.doc.storage.workspaceId='outra-ug';assert.equal((await s.call()).status,404);s.doc.storage.workspaceId=s.scope.workspace;
 s.meta.permissions=[{type:'anyone'}];assert.equal((await s.call()).status,403);assert.equal(s.downloads(),0);s.meta.permissions=[{type:'user'}];
 assert.equal((await s.call({bytes:async()=>new Response('x'.repeat(bytes.length+1))})).status,409);
 assert.equal((await s.call({bytes:async()=>new Response(Buffer.alloc(bytes.length))})).status,409);
 assert.equal((await s.call({bytes:async()=>new Response('',{status:404})})).status,503);
});
