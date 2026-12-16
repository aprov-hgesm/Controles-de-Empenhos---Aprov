import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {existsSync,readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {gate,scenario,seed,remove,supplier,metadata} from './prisma-fiscal-emulator-fixtures.mjs';
assert.equal(process.env.GOOGLE_CLOUD_PROJECT||process.env.GCLOUD_PROJECT,'demo-emprovex-security');
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
assert.equal(process.env.PRISMA_FISCAL_EMULATOR,'1');
const hooks=registerHooks({
 resolve(id,ctx,next){
  if(id.startsWith('.')&&ctx.parentURL?.startsWith('file:')){
   const u=new URL(id,ctx.parentURL);
   if(!/\.(?:ts|mjs|js|json)$/.test(u.pathname)&&existsSync(fileURLToPath(u)+'.ts'))return next(u.href+'.ts',ctx);
   if(id.endsWith('firebase-applet-config.json'))return {url:u.href,shortCircuit:true,format:'module'};
  }return next(id,ctx);
 },
 load(url,ctx,next){if(url.endsWith('/firebase-applet-config.json'))return {format:'module',shortCircuit:true,source:'export default '+readFileSync(fileURLToPath(url),'utf8')};return next(url,ctx);}
});
const {FiscalFirestore}=await import('../lib/server/consulta-drive/fiscalFirestore.ts');
const {confirmFiscalReceipt,enqueueReviewedFiscal}=await import('../lib/server/consulta-drive/fiscalReceipt.ts');
const {stageFiscalPdf}=await import('../lib/server/consulta-drive/fiscalStage.ts');
const {verifyDefinitivePdf,registeredFiscalPdf}=await import('../lib/server/consulta-drive/fiscalPdf.ts');
const scope={uid:'fiscal-test-uid',workspace:'prisma-fiscal-demo',ug:'000001'};
const db=await FiscalFirestore.open(scope);
const req=new Request('http://localhost/test',{method:'POST'});
const verify=pdf=>verifyDefinitivePdf(db,req,pdf);
const run=(input,fail)=>confirmFiscalReceipt(db,input,verify,fail);
const read=(c,id)=>db.get(db.path(c,id));
const state=async s=>({emp:(await read('empenhos',s.empenho))?.data,invoice:(await read('invoices',s.key))?.data,queue:(await read('fiscalQueue',s.queueId))?.data,number:(await read('fiscalNumberLocks',supplier+'_'+s.meta.numero))?.data,pdf:(await read('fiscalPdfLocks',s.pdf.storage.sha256))?.data});
const download=async key=>registeredFiscalPdf(db,new Request('http://localhost/pdf',{method:'POST',body:JSON.stringify({recordKey:key})}));
await gate(scope);
let count=0;
async function check(name,fn){await fn();count++;console.log('PASS Firestore Emulator — '+name);}
await check('cadastro manual sem PDF, série opcional não verificada e bloqueio de dupla baixa',async()=>{
 const {manualReceipt}=await import('../lib/server/consulta-drive/manualLifecycle.ts');
 for(const [numero,serie] of [['196',undefined],['197','002']]){
  const s=await scenario(scope,numero,'MANUAL-'+numero,{queue:false,available:5});
  const emp=(await state(s)).emp;
  const candidate={id:numero,empenhoId:emp.id,supplier:emp.supplier,supplierCnpj:supplier,issueDate:s.meta.data,items:[{itemId:emp.items[0].id,quantity:2,unitPrice:999,subtotal:1998}],totalValue:1998,...(serie?{fiscalSeries:serie,fiscalSeriesVerified:true}:{})};
  const receipt=await manualReceipt(db,{invoice:candidate,targetEmpenho:emp});
  assert.equal(receipt.updatedTargetEmpenho.items[0].received,2);
  assert.equal(receipt.updatedInvoice.totalValue,2*emp.items[0].unitPrice);
  assert.equal(receipt.updatedInvoice.notaFiscalPdf,undefined);
  assert.equal(receipt.updatedInvoice.fiscalSeries,serie?'2':undefined);
  assert.notEqual(receipt.updatedInvoice.fiscalSeriesVerified,true);
  await assert.rejects(manualReceipt(db,{invoice:candidate,targetEmpenho:receipt.updatedTargetEmpenho}),e=>e.status===409);
  await assert.rejects(run({...s.manual,empenhoRevision:receipt.updatedTargetEmpenho.revision}),e=>e.status===409);
  assert.equal((await state(s)).emp.items[0].received,2);
 }
});
await check('manual/import simultâneos, replay e PDF definitivo',async()=>{
 const s=await scenario(scope,'101','CROSS');
 const outcomes=await Promise.allSettled([run(s.manual),run(s.imported)]);
 assert.equal(outcomes.filter(x=>x.status==='fulfilled'&&x.value.state==='confirmada').length,1,JSON.stringify(outcomes.map(x=>x.status==='fulfilled'?{status:x.status,state:x.value.state}:{status:x.status,code:x.reason?.status,message:x.reason?.message})));
 assert.ok(outcomes.every(x=>x.status==='fulfilled'||x.reason.status===409));
 const after=await state(s);assert.equal(after.emp.items[0].received,2);assert.equal(after.invoice.recordKey,s.key);assert.equal(after.queue.state,'confirmada');assert.equal(after.pdf.recordKey,s.key);
 assert.equal((await run(s.manual)).state,'existente');assert.equal((await run(s.imported)).state,'existente');
 assert.equal((await state(s)).emp.items[0].received,2);
 await remove(scope,'fiscalQueue',s.queueId);
 const result=await download(s.key);assert.equal(result.status,200);assert.deepEqual(Buffer.from(await result.arrayBuffer()),s.bytes);
 assert.equal(result.headers.get('cache-control'),'private, no-store');
 const other=await FiscalFirestore.open({...scope,workspace:'prisma-other-demo',ug:'000002'});
 const denied=await registeredFiscalPdf(other,new Request('http://localhost/pdf',{method:'POST',body:JSON.stringify({recordKey:s.key})}));assert.equal(denied.status,404);
 await remove(scope,'fiscalTestPdf',s.pdf.storage.objectKey);
 assert.notEqual((await download(s.key)).status,200);assert.equal((await state(s)).invoice.recordKey,s.key);
});
await check('duas notas diferentes disputam o mesmo saldo',async()=>{
 const one=await scenario(scope,'102','BALANCE',{queue:false}),two=await scenario(scope,'103','BALANCE',{queue:false});
 const outcomes=await Promise.allSettled([run(one.manual),run(two.manual)]);
 assert.equal(outcomes.filter(x=>x.status==='fulfilled'&&x.value.state==='confirmada').length,1,JSON.stringify(outcomes.map(x=>x.status==='fulfilled'?{status:x.status,state:x.value.state}:{status:x.status,code:x.reason?.status,message:x.reason?.message})));
 assert.ok(outcomes.every(x=>x.status==='fulfilled'||x.reason.status===409));
 assert.equal((await read('empenhos',one.empenho)).data.items[0].received,2);
 assert.equal(Number(!!(await read('invoices',one.key)))+Number(!!(await read('invoices',two.key))),1);
 const failed=outcomes[0].status==='rejected'?one:two;
 await assert.rejects(run({...failed.manual,empenhoRevision:2}),e=>e.status===409);
});
await check('ABORTED abre nova transação, confere novamente e aplica apenas uma baixa',async()=>{
 const s=await scenario(scope,'118','RETRY',{queue:false});
 const originalFetch=globalThis.fetch;
 let commits=0,starts=0,verified=0;
 globalThis.fetch=async (url,init)=>{
  if(url===db.root+':beginTransaction')starts++;
  if(url===db.root+':commit'&&++commits===1){
   return new Response(JSON.stringify({error:{status:'ABORTED'}}),{status:409});
  }
  return originalFetch(url,init);
 };
 try{
  const result=await confirmFiscalReceipt(db,s.manual,async pdf=>{verified++;await verify(pdf);});
  assert.equal(result.state,'confirmada');
  assert.equal(starts,2);assert.equal(commits,2);assert.equal(verified,1);
  assert.equal((await state(s)).emp.items[0].received,2);
  assert.equal((await state(s)).invoice.recordKey,s.key);
 }finally{globalThis.fetch=originalFetch;}
});
await check('rollback real antes do commit com todas as escritas preparadas',async()=>{
 const s=await scenario(scope,'104','ROLLBACK');
 const before=await state(s);
 await assert.rejects(run(s.imported,()=>{throw Error('falha injetada após NF, baixa, fila e locks preparados');}),/falha injetada/);
 assert.deepEqual(await state(s),before);
 assert.equal((await run(s.imported)).state,'confirmada');
});
await check('revisão vencida e série histórica ambígua',async()=>{
 const s=await scenario(scope,'105','LEGACY');
 await assert.rejects(run({...s.imported,revision:2}),e=>e.status===409);
 await seed(scope,'invoices','nf_legacy_105',{id:'000105',supplierCnpj:supplier,empenhoId:'LEGACY',items:[],totalValue:1});
 await assert.rejects(run(s.manual),e=>e.status===409);
 assert.equal((await state(s)).emp.items[0].received,0);
});
await check('série distinta comprovada e preço/quantidade decimais',async()=>{
 const a=await scenario(scope,'106','SERIESA',{queue:false,available:5,qty:'1.25',price:'2.4',total:'3.00'});
 const b=await scenario(scope,'106','SERIESB',{queue:false,series:'2'});
 assert.equal((await run(a.manual)).state,'confirmada');assert.equal((await run(b.manual)).state,'confirmada');
 assert.equal((await state(a)).emp.items[0].received,1.25);
 assert.equal((await state(a)).invoice.totalValue,3);
});
await check('divergência de pendência e destinatário bloqueiam',async()=>{
 const s=await scenario(scope,'107','CONFLICT');
 await seed(scope,'fiscalQueue',s.queueId,{ug:scope.ug,state:'recebida',revision:1,origin:'foto-pdf',metadata:{...s.meta,total:'11.00'},pdf:s.pdf});
 await assert.rejects(run(s.manual),e=>e.status===409);
 await assert.rejects(run({...s.manual,metadata:{...s.meta,destinatario:supplier}}),e=>e.status===422);
 assert.equal((await state(s)).emp.items[0].received,0);
});
await check('PDF/foto conferido entra na fila oficial, reenvio mantém uma reserva e registro definitivo',async()=>{
 const s=await scenario(scope,'108','HANDOFF',{queue:false,staging:false});
 const form=new FormData();form.set('pdf',new File([s.bytes],'danfe.pdf',{type:'application/pdf'}));form.set('emitente',s.meta.emitente);form.set('serie',s.meta.serie);form.set('numero',s.meta.numero);form.set('empenho',s.empenho);
 const pdf=await stageFiscalPdf(db,req,form),repeat=await stageFiscalPdf(db,req,form);
 assert.equal(repeat.storage.objectKey,pdf.storage.objectKey);
 const first=await enqueueReviewedFiscal(db,{metadata:s.meta,pdf,empenho:s.empenho,origin:'gmail-pdf'},verify);
 const second=await enqueueReviewedFiscal(db,{metadata:s.meta,pdf:repeat,empenho:s.empenho,origin:'foto-pdf'},verify);
 assert.equal(first.id,second.id);assert.equal(first.state,'recebida');
 const row=await read('fiscalQueue',first.id);
 assert.equal(row.data.evidence.length,2);assert.equal(row.data.revision,2);
 const result=await run({channel:'import',queueId:first.id,revision:2,empenho:s.empenho,empenhoRevision:1});
 assert.equal(result.state,'confirmada');assert.equal(result.invoice.notaFiscalPdf.storage.objectKey,pdf.storage.objectKey);
 await remove(scope,'fiscalQueue',first.id);
 const downloaded=await download(s.key);assert.equal(downloaded.status,200);assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()),s.bytes);
 const replay=await enqueueReviewedFiscal(db,{metadata:s.meta,pdf,empenho:s.empenho,origin:'foto-pdf'},verify);
 assert.equal(replay.state,'existente');assert.equal((await read('empenhos',s.empenho)).data.items[0].received,2);
});
await check('correção humana do pré-cadastro, CAS, PDF imutável e saldo intacto',async()=>{
 const {ingestDemoPdf,correctDraft,draftBytes}=await import('../lib/server/consulta-drive/fiscalIntake.ts');
 const s=await scenario(scope,'109','CORRECTION',{queue:false,staging:false});
 const p=await ingestDemoPdf(db,'input-correction',{bytes:s.bytes,origin:'foto-pdf',name:'danfe.pdf'});
 const q=await read('fiscalQueue',p.id);
 await assert.rejects(correctDraft(db,p.id,q.data.revision,{...s.meta,reviewed:false},'teste'),e=>e.status===422);
 await assert.rejects(correctDraft(db,p.id,q.data.revision,{...s.meta,destinatario:supplier},'teste'),e=>e.status===422);
 const results=await Promise.allSettled([correctDraft(db,p.id,q.data.revision,s.meta,'Conferido com original'),correctDraft(db,p.id,q.data.revision,s.meta,'Conferido com original')]);
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
 const updated=await read('fiscalQueue',p.id);
 assert.equal(updated.data.revision,q.data.revision+1);assert.equal(updated.data.state,'recebida');assert.equal(updated.data.inputSha,q.data.inputSha);assert.deepEqual(await draftBytes(db,updated.data),s.bytes);
 assert.equal(updated.data.lastCorrection.uid,scope.uid);assert.deepEqual(updated.data.extractedMetadata,q.data.metadata);
 assert.equal((await read('empenhos',s.empenho)).data.items[0].received,0);assert.equal(await read('invoices',s.key),null);
});
await check('NFS-e: medição financeira, replay idempotente, colisão legada e exclusão protegida',async()=>{
 const {fiscalIdentity,classifyFiscalCollision}=await import('../lib/danfeIdentity.ts');
 const service=await scenario(scope,'193','SERVICE',{queue:false,series:'NFSE',unit:'SV',price:'1.00',qty:'250.45',total:'250.45',available:300,empenhoId:'2026NE901'});
 const identity=fiscalIdentity(service.meta);assert.equal(identity.serie,'NFSE');
 assert.equal(classifyFiscalCollision(identity,{...service.meta,serie:'1',seriesVerified:true},true),'review');
 const src={origin:'chat',references:[service.empenho]};
 const receipt=()=>confirmFiscalReceipt(db,service.manual,verify,undefined,src);
 assert.equal((await receipt()).state,'confirmada');assert.equal((await receipt()).state,'existente');
 assert.equal((await state(service)).emp.items[0].received,250.45);assert.equal((await state(service)).invoice.totalValue,250.45);
 const {manualDelete}=await import('../lib/server/consulta-drive/manualLifecycle.ts');
 const current=(await state(service)).emp;
 await manualDelete(db,{invoiceRecordKey:service.key,updatedEmpenho:current});
 assert.equal((await state(service)).emp.items[0].received,0);
 await assert.rejects(receipt(),e=>e.status===409&&/excluída/.test(e.message));
 assert.equal((await state(service)).emp.items[0].received,0);assert.equal((await state(service)).invoice,undefined);
});
await check('NFS-e legada: recupera a própria pendência sem dupla baixa; bloqueia documentos e decisões distintos',async()=>{
 const {recoverableServiceDraft,pendingIdentityReason}=await import('../lib/server/consulta-drive/serviceRecovery.ts');
 const s=await scenario(scope,'194','LEGACY-SERVICE',{queue:false,series:'NFSE',unit:'SV',price:'1.00',qty:'250.45',total:'250.45',available:300,empenhoId:'2026NE902'});
 const src={origin:'chat',references:[s.empenho],packageId:'legacy-package',fileId:'legacy-original',recoveryQueueId:s.queueId};
 const sha=s.pdf.storage.sha256;
 const legacy={ug:scope.ug,state:'revisão manual',revision:3,origin:'chat-pdf',draft:true,automaticException:true,
  inputProvider:'drive-private-package',inputSha:sha,inputFileId:src.fileId,inputPackageId:src.packageId,definitiveFileId:s.pdf.storage.objectKey,
  automaticReason:pendingIdentityReason,provenance:{referenciasNe:src.references},
  metadata:{numero:s.meta.numero,itens:[],warnings:['Ficha ou operação fiscal exige conferência.'],reviewed:false,seriesVerified:false,operacaoLeitura:'revisar'}};
 const recover=(q,source=src)=>recoverableServiceDraft(q,source,s.meta,sha,s.pdf.storage.objectKey,scope.ug);
 assert.equal(recover(legacy),true);
 for(const patch of [{state:'rejeitada'},{reason:'Decisão humana'},{lastCorrection:{uid:scope.uid}},{reopenedBy:scope.uid},{inputSha:'0'.repeat(64)},{inputFileId:'outro'},{inputPackageId:'outro'},{definitiveFileId:'outro'},{ug:'000002'},{metadata:{...legacy.metadata,emitente:'33333333000191'}},{metadata:{...legacy.metadata,serie:'1'}},{metadata:{...legacy.metadata,total:'250.46'}},{metadata:{...legacy.metadata,reviewed:true}},{metadata:{...legacy.metadata,itens:[{...s.meta.itens[0],quantity:'1'}]}}])assert.equal(recover({...legacy,...patch}),false,JSON.stringify(patch));
 assert.equal(recover(legacy,{...src,references:['2026NE999']}),false);
 const receipt=()=>confirmFiscalReceipt(db,s.manual,verify,undefined,src);
 // Exact draft must still be present when the transaction executes.
 await assert.rejects(receipt(),e=>e.status===409&&e.message===pendingIdentityReason);
 await seed(scope,'fiscalQueue',s.queueId,{...legacy,reason:'Decisão humana'});
 await assert.rejects(receipt(),e=>e.status===409&&e.message===pendingIdentityReason);
 await seed(scope,'fiscalQueue',s.queueId,legacy);
 const conflictId='00000000-0000-4000-8000-000000000195';
 await seed(scope,'fiscalQueue',conflictId,{...legacy,inputSha:'f'.repeat(64),inputPackageId:'outra-pasta',inputFileId:'outro-pdf'});
 await assert.rejects(receipt(),e=>e.status===409&&e.message===pendingIdentityReason&&e.blockingQueueId===conflictId&&e.conflictKind==='other-pending');
 assert.equal((await state(s)).emp.items[0].received,0);assert.equal((await state(s)).invoice,undefined);
 await remove(scope,'fiscalQueue',conflictId);
 assert.equal((await receipt()).state,'confirmada');
 const after=await state(s);assert.equal(after.emp.items[0].received,250.45);assert.equal(after.invoice.recordKey,s.key);assert.equal(after.queue.state,'confirmada');
 assert.equal(after.queue.extractedMetadata.numero,s.meta.numero);assert.equal(after.queue.metadata.serie,'NFSE');
 assert.equal((await confirmFiscalReceipt(db,{...s.manual,empenhoRevision:after.emp.revision},verify,undefined,{origin:src.origin,references:src.references,packageId:src.packageId,fileId:src.fileId})).state,'existente');
 assert.equal((await state(s)).emp.items[0].received,250.45);
});
await check('excluir pendência libera novo pacote, preserva PDF e saldo',async()=>{
 const {discardPending,packageResetPath,pendingResetPath}=await import('../lib/server/consulta-drive/pendingReset.ts');
 const s=await scenario(scope,'198','RESET',{queue:false,available:5,empenhoId:'2026NE903'});
 const digest=s.pdf.storage.sha256,packageId='old-package-198';
 const row={ug:scope.ug,state:'revisão manual',revision:3,origin:'chat-pdf',metadata:{...s.meta,reviewed:false,seriesVerified:false},automaticException:true,draft:true,inputSha:digest,inputPackageId:packageId,inputFileId:'old-file',definitiveFileId:s.pdf.storage.objectKey};
 await seed(scope,'fiscalQueue',s.queueId,row);
 assert.equal(await discardPending(db,s.queueId,2),false);
 assert.equal(await discardPending(db,s.queueId,3),true);
 assert.equal(await read('fiscalQueue',s.queueId),null);
 assert.equal(await read('fiscalPdfStaging',digest),null);
 assert.ok(await read('fiscalTestPdf',s.pdf.storage.objectKey));
 assert.equal((await state(s)).emp.items[0].received,0);
 assert.ok(await db.get(packageResetPath(db,packageId)));
 assert.equal((await db.get(pendingResetPath(db,s.queueId))).data.lastRevision,3);
 await seed(scope,'fiscalPdfStaging',digest,{recordKey:s.key,empenho:s.empenho,ug:scope.ug,folderKey:s.pdf.storage.folderKey,objectKey:s.pdf.storage.objectKey,hash:digest,size:s.pdf.size});
 const oldSource={origin:'chat',references:[s.empenho],packageId,fileId:'old-file'};
 await assert.rejects(confirmFiscalReceipt(db,s.manual,verify,undefined,oldSource),e=>e.status===409&&/descartado/.test(e.message));
 assert.equal((await state(s)).emp.items[0].received,0);
 assert.equal((await confirmFiscalReceipt(db,s.manual,verify,undefined,{...oldSource,packageId:'new-package-198'})).state,'confirmada');
 assert.equal((await state(s)).emp.items[0].received,2);
 await seed(scope,'fiscalQueue',s.queueId,{...row,state:'confirmada',recordKey:s.key,revision:4});
 assert.equal(await discardPending(db,s.queueId,4),false);
 assert.ok((await state(s)).invoice);
});
console.log('FIRESTORE FISCAL: '+count+'/'+count+' cenários aprovados. Nenhum acesso externo.');
hooks.deregister();
