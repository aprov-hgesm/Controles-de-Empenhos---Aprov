// Real Firestore emulator, simulated Google REST responses, no external connection.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {registerHooks} from 'node:module';
import {existsSync,readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {gate,scenario,seed,read} from './prisma-fiscal-emulator-fixtures.mjs';
import {connect} from '../ops/consulta-drive/drive.mjs';
import {prepareFiscalEnvelope,publishFiscalEnvelope} from '../ops/consulta-drive/danuzio5-envelope.mjs';
assert.equal(process.env.GOOGLE_CLOUD_PROJECT||process.env.GCLOUD_PROJECT,'demo-emprovex-security');
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
assert.equal(process.env.PRISMA_FISCAL_EMULATOR,'1');
registerHooks({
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
const {runInboxCycle,reconcileInboxPending,inboxWindow}=await import('../lib/server/consulta-drive/inboxProcessor.ts');
const {confirmDraft,draftBytes}=await import('../lib/server/consulta-drive/fiscalIntake.ts');
const {firestoreFiscalPanel}=await import('../lib/server/consulta-drive/fiscalPanel.ts');
const {confirmFiscalReceipt}=await import('../lib/server/consulta-drive/fiscalReceipt.ts');
const {verifyDefinitivePdf,registeredFiscalPdf}=await import('../lib/server/consulta-drive/fiscalPdf.ts');
const {stageFiscalPdf}=await import('../lib/server/consulta-drive/fiscalStage.ts');
const {extractDanfe}=await import('../ops/consulta-drive/danfe-extract.mjs');
const scope={uid:'integration-test-uid',workspace:'integration-demo',ug:'000001'};
const db=await FiscalFirestore.open(scope),request=new Request('http://localhost/integration',{method:'POST'});
const sha=b=>createHash('sha256').update(b).digest('hex');
const folders={Entrada:'inbox-test',Pendentes:'pending-test','Concluídas':'done-test'};
const folderMime='application/vnd.google-apps.folder';
const binding='integration-test-binding',store=new Map();
let seq=0,failMove=false,failWrite=false,failReadId='';
function add(id,name,parent,mime,bytes=Buffer.alloc(0),props={}){
 const metadata={id,name,mimeType:mime,parents:parent?[parent]:[],trashed:false,ownedByMe:true,permissions:[{type:'user',role:'owner'}],size:String(bytes.length),appProperties:props};
 store.set(id,{metadata,bytes});return id;
}
for(const [name,id] of Object.entries(folders))add(id,name,null,folderMime,Buffer.alloc(0),{prismaBinding:binding});
const j=(value,status=200)=>Response.json(value,{status});
const missing=()=>j({error:'missing'},404);
async function fakeFetch(input,options={}){
 const u=new URL(input),method=options.method||'GET';
 if(u.hostname==='oauth2.googleapis.com')return j({access_token:'synthetic-token',scope:'https://www.googleapis.com/auth/drive.file'});
 assert.ok(u.hostname==='www.googleapis.com','No external network allowed');
 assert.equal(options.headers.Authorization,'Bearer synthetic-token');
 const parts=u.pathname.split('/'),id=parts.at(-1);
 if(id==='generateIds')return j({ids:['output-'+(++seq)]});
 if(u.pathname.startsWith('/upload/')){
  if(failWrite){failWrite=false;return j({error:'simulated write failure'},503);}
  const boundary=options.headers['Content-Type'].split('boundary=')[1],body=Buffer.from(options.body),marker=Buffer.from('\r\n--'+boundary);
  const head=body.indexOf(Buffer.from('\r\n\r\n'))+4,end=body.indexOf(marker,head);
  const meta=JSON.parse(body.subarray(head,end).toString());
  const start=body.indexOf(Buffer.from('\r\n\r\n'),end)+4,last=body.indexOf(marker,start);
  const bytes=body.subarray(start,last);
  if(method==='PATCH'){
   const old=store.get(id);if(!old)return missing();
   old.metadata={...old.metadata,...meta,size:String(bytes.length)};old.bytes=bytes;return j(old.metadata);
  }
  if(store.has(meta.id))return j({error:'exists'},409);
  add(meta.id,meta.name,meta.parents[0],meta.mimeType,bytes,meta.appProperties);
  return j(store.get(meta.id).metadata);
 }
 if(id==='files'){
  const parent=/^'([^']+)' in parents/.exec(u.searchParams.get('q')||'')?.[1];
  return j({files:[...store.values()].map(x=>x.metadata).filter(m=>m.parents.includes(parent)&&!m.trashed)});
 }
 const file=store.get(id);if(!file)return missing();
 if(method==='PATCH'){
  if(failMove){failMove=false;return j({error:'simulated move failure'},503);}
  assert.equal(file.metadata.parents[0],u.searchParams.get('removeParents'));
  file.metadata.parents=[u.searchParams.get('addParents')];return j(file.metadata);
 }
 if(u.searchParams.get('alt')==='media'){if(failReadId===id){failReadId='';return j({error:'temporary read failure'},503);}return new Response(new Uint8Array(file.bytes));}
 return j(file.metadata);
}
const drive=await connect({client_id:'fixture',client_secret:'fixture',refresh_token:'fixture'},fakeFetch),transport=drive.inbox({folders,binding});
function job(id,operacao,parametros,origem='chat',extra={}){
 return {version:1,id,workspace:scope.workspace,ug:scope.ug,origem,operacao,parametros,...extra};
}
function pack(id,payload,attachment){
 add(id,id,folders.Entrada,folderMime);
 if(attachment)add(attachment.id,'danfe.pdf',id,'application/pdf',attachment.bytes);
 add(id+'-request','solicitacao.json',id,'application/json',Buffer.from(JSON.stringify(payload)));
 return id;
}
function result(id){const file=[...store.values()].find(x=>x.metadata.parents[0]===id&&x.metadata.name==='resultado.json');assert.ok(file);return JSON.parse(file.bytes.toString());}
function parent(id){return store.get(id).metadata.parents[0];}
const run=()=>runInboxCycle(db,request,transport);
const readDoc=async(c,id)=>(await db.get(db.path(c,id)))?.data;
await gate(scope);
let count=0;async function check(name,fn){await fn();count++;console.log('PASS Inbox — '+name);}
await check('empty Entrada does not access business database',async()=>{
 const guarded=new Proxy(db,{get(){throw Error('empty cycle accessed database');}});
 const summary=await runInboxCycle(guarded,request,transport);assert.equal(summary.verificados,0);
});
await check('invalid and wrong workspace packages move to Pendentes; no arbitrary operation',async()=>{
 pack('invalid-job',job('invalid','enviar-email',{approved:true}));
 pack('wrong-scope',job('wrong','obter-ne',{empenho:'x'},'chat',{workspace:'another-workspace'}));
 await run();assert.equal(parent('invalid-job'),folders.Pendentes);assert.equal(parent('wrong-scope'),folders.Pendentes);
 assert.equal(result('invalid-job').estado,'pendente');
});
for(const [origin,number,label,documentoOrigem] of [['chat','980001','INBOXCHAT','pdf'],['gmail','980002','INBOXGMAIL','pdf'],['chat','980003','INBOXFOTO','foto']]){
 await check(origin+'/'+documentoOrigem+' intake, confirmation, movement and original document',async()=>{
  const s=await scenario(scope,number,label,{queue:false,staging:false,available:10});
  const id='package-'+number,fileId='attachment-'+number;
  const payload=job('request-'+number,'pre-cadastrar-nf',{fileId,sha256:sha(s.bytes),documentoOrigem},origin);
  pack(id,payload,{id:fileId,bytes:s.bytes});
  await run();
  assert.equal(parent(id),folders.Pendentes);const pending=result(id);assert.equal(pending.estado,'pendente');assert.ok(pending.queueId);
  const row=await readDoc('fiscalQueue',pending.queueId);
  assert.equal(row.origin,documentoOrigem==='foto'?'foto-pdf':origin==='chat'?'chat-pdf':'gmail-pdf');
  assert.equal((await readDoc('empenhos',s.empenho)).items[0].received,0);
  assert.equal(await readDoc('invoices',s.key),undefined);
  const receipt=await confirmDraft(db,request,pending.queueId,row.revision,s.empenho,1);
  assert.equal(receipt.state,'confirmada');
  failMove=true;await reconcileInboxPending(db,transport);assert.equal(parent(id),folders.Pendentes);
  await reconcileInboxPending(db,transport);assert.equal(parent(id),folders['Concluídas']);assert.equal(result(id).recordKey,s.key);
  assert.equal((await readDoc('empenhos',s.empenho)).items[0].received,2);
  // A new request ID for identical document must not cause a new baixa.
  const replay='replay-'+number,otherFile='other-'+number;
  pack(replay,job('replay-request-'+number,'pre-cadastrar-nf',{fileId:otherFile,sha256:sha(s.bytes),documentoOrigem},origin),{id:otherFile,bytes:s.bytes});
  await run();assert.equal(parent(replay),folders['Concluídas']);assert.equal((await readDoc('empenhos',s.empenho)).items[0].received,2);
  const lookup='lookup-'+number;pack(lookup,job('lookup-request-'+number,'obter-nf',{recordKey:s.key}));
  await run();assert.equal(parent(lookup),folders['Concluídas']);
  const [pdf]=result(lookup).anexos;assert.equal(pdf.sha256,sha(s.bytes));assert.deepEqual(store.get(pdf.fileId).bytes,s.bytes);
 });
}
await check('failure after result persisted retries movement only, conflicting ID stays pending',async()=>{
 const s=await scenario(scope,'980004','INBOXREPLAY',{queue:false,staging:false});
 const payload=job('move-test','pre-cadastrar-nf',{fileId:'move-pdf',sha256:sha(s.bytes)});
 pack('move-pkg',payload,{id:'move-pdf',bytes:s.bytes});failMove=true;
 await run();assert.equal(parent('move-pkg'),folders.Entrada);
 const first=result('move-pkg');assert.ok(first.queueId);
 await run();assert.equal(parent('move-pkg'),folders.Pendentes);assert.deepEqual(result('move-pkg'),first);
 const row=await readDoc('fiscalQueue',first.queueId);assert.equal(row.revision,1);
 pack('conflict-pkg',job('move-test','obter-ne',{empenho:s.empenho}));await run();assert.equal(parent('conflict-pkg'),folders.Pendentes);assert.match(result('conflict-pkg').motivo,/ID já utilizado/);
});
await check('inaccessible or foreign PDF never enters fiscal queue; malformed manifest stays pending',async()=>{
 const s=await scenario(scope,'980005','INBOXFOREIGN',{queue:false,staging:false});
 add('external-pdf','danfe.pdf',folders.Pendentes,'application/pdf',s.bytes);
 pack('foreign-pkg',job('foreign','pre-cadastrar-nf',{fileId:'external-pdf',sha256:sha(s.bytes)}));
 pack('bad-json',null);
 await run();assert.equal(parent('foreign-pkg'),folders.Pendentes);assert.equal(parent('bad-json'),folders.Pendentes);
 assert.equal(result('foreign-pkg').queueId,undefined);
});
await check('concurrent cycles create one fiscal queue and one result',async()=>{
 const s=await scenario(scope,'980006','INBOXRACE',{queue:false,staging:false});
 pack('race-pkg',job('race','pre-cadastrar-nf',{fileId:'race-pdf',sha256:sha(s.bytes)}),{id:'race-pdf',bytes:s.bytes});
 await Promise.all([run(),run()]);await run();assert.equal(parent('race-pkg'),folders.Pendentes);
 const r=result('race-pkg');assert.ok(r.queueId);assert.equal((await readDoc('fiscalQueue',r.queueId)).revision,1);
 assert.equal([...store.values()].filter(x=>x.metadata.parents[0]==='race-pkg'&&x.metadata.name==='resultado.json').length,1);
});
await check('failed result write recovers on next cycle without duplicating intake',async()=>{
 const s=await scenario(scope,'980007','INBOXWRITE',{queue:false,staging:false});
 pack('write-pkg',job('write','pre-cadastrar-nf',{fileId:'write-pdf',sha256:sha(s.bytes)}),{id:'write-pdf',bytes:s.bytes});
 failWrite=true;await run();assert.equal(parent('write-pkg'),folders.Entrada);
 await run();assert.equal(parent('write-pkg'),folders.Pendentes);
 const row=await readDoc('fiscalQueue',result('write-pkg').queueId);assert.equal(row.revision,1);
 assert.equal((await readDoc('empenhos',s.empenho)).items[0].received,0);
});
await check('transient PDF failure retries without finalizing or duplicating',async()=>{
 const s=await scenario(scope,'980008','TRANSIENT',{queue:false,staging:false});
 pack('transient-pkg',job('transient','pre-cadastrar-nf',{fileId:'transient-pdf',sha256:sha(s.bytes)}),{id:'transient-pdf',bytes:s.bytes});
 failReadId='transient-pdf';await run();assert.equal(parent('transient-pkg'),folders.Entrada);
 await run();assert.equal(parent('transient-pkg'),folders.Pendentes);
 assert.equal((await readDoc('fiscalQueue',result('transient-pkg').queueId)).revision,1);
 assert.equal((await readDoc('empenhos',s.empenho)).items[0].received,0);
});
await check('current NE query is read-only, scoped and timestamped',async()=>{
 const s=await scenario(scope,'980009','QUERY',{queue:false,staging:false});
 const before=await readDoc('empenhos',s.empenho);
 pack('query-pkg',job('query','consultar-empenho',{empenho:s.empenho}));
 await run();assert.equal(parent('query-pkg'),folders['Concluídas']);
 const data=result('query-pkg').dados;assert.equal(data.empenho,s.empenho);assert.equal(data.itens[0].saldo,3);assert.ok(data.referencia);assert.ok(data.observadoEm);
 assert.deepEqual(await readDoc('empenhos',s.empenho),before);
});
await check('D5 Gmail PDF + JSON: private pilot, ordinary NF record, balance, same PDF, and chat replay',async()=>{
 const s=await scenario(scope,'980020','D5CYCLE',{queue:false,staging:false,available:10});
 const id='d5-gmail',fileId='d5-pdf',gmailThreadId='1a00000000000020';
 const notaPreparada={versao:1,emitente:s.meta.emitente,destinatario:s.meta.destinatario,serie:s.meta.serie,numero:s.meta.numero,data:s.meta.data,total:s.meta.total,
  itens:s.meta.itens.map(({description,unit,quantity,price})=>({description,unit,quantity,price,subtotal:s.meta.total}))};
 add(id,id,folders.Entrada,folderMime);
 const packageInput=prepareFiscalEnvelope({...scope,packageId:id,origin:'gmail',sourceId:'d5-message-fixture',gmailThreadId,note:notaPreparada,pdf:s.bytes},scope);
 const prepared=await publishFiscalEnvelope(packageInput,{putVerified:async ({packageId,name,mime,bytes,sha256})=>{
   const outputId=name==='danfe.pdf'?fileId:id+'-'+name.replaceAll('.','-');
   assert.equal(packageId,id);
   add(outputId,name,packageId,mime,bytes);
   assert.equal(sha(store.get(outputId).bytes),sha256);
   return outputId;
 }});
 assert.equal(prepared.sha256,sha(s.bytes));
 const preview=()=>runInboxCycle(db,request,transport,{previewOnly:true});
 await preview();
 const pending=result(id),row=await readDoc('fiscalQueue',pending.queueId);
 assert.equal(row.metadata.readingSource,'chat-structured');
 assert.equal(row.metadata.seriesVerified,false);
 assert.equal(row.metadata.reviewed,false);
 assert.equal(parent(id),folders.Pendentes);
 assert.equal((await readDoc('empenhos',s.empenho)).items[0].received,0);
 assert.equal(await readDoc('invoices',s.key),undefined);
 const panel=firestoreFiscalPanel(db,request,async()=>transport,true);
 const [shown]=(await panel.list(scope)).filter(p=>p.chave===pending.queueId);
 assert.equal(shown.resultado,'unico');
 assert.equal(shown.candidatos[0].empenho,s.empenho);
 assert.equal(shown.gmailThreadId,gmailThreadId);
 assert.equal(shown.confirmavel,false);
 await assert.rejects(()=>confirmDraft(db,request,pending.queueId,row.revision,s.empenho,1), /alterado/);
 // Lab driver substitutes for the still unconnected trusted producer. The
 // production preview can never promote its own JSON into a fiscal approval.
 const bytes=await draftBytes(db,row,transport);
 assert.deepEqual(bytes,s.bytes);
 const original=extractDanfe(bytes).metadata;
 assert.deepEqual(original.warnings,[]);
 for(const k of ['emitente','destinatario','serie','numero','data','total'])assert.equal(original[k],notaPreparada[k]);
 assert.deepEqual(original.itens,notaPreparada.itens);
 const form=new FormData();
 form.set('pdf',new File([new Uint8Array(bytes)],'danfe.pdf',{type:'application/pdf'}));
 for(const k of ['emitente','serie','numero'])form.set(k,original[k]);
 form.set('empenho',s.empenho);
 const pdf=await stageFiscalPdf(db,request,form);
 const revision=row.revision+1, metadata={...original,reviewed:true,seriesVerified:true};
 await seed(scope,'fiscalQueue',pending.queueId,{...row,metadata,state:'recebida',draft:false,pdf,revision});
 const input={channel:'import',empenho:s.empenho,empenhoRevision:1,queueId:pending.queueId,revision};
 const commit=()=>confirmFiscalReceipt(db,input,p=>verifyDefinitivePdf(db,request,p));
 assert.equal((await commit()).state,'confirmada');
 assert.equal((await commit()).state,'existente');
 const received=await readDoc('empenhos',s.empenho),invoice=await readDoc('invoices',s.key);
 assert.equal(received.items[0].quantity-received.items[0].received,8);
 assert.equal(invoice.empenhoId,s.empenho);
 assert.equal(invoice.localizacaoAtual,'APROVISIONAMENTO');
 assert.equal(invoice.totalValue,10);
 assert.equal(invoice.fiscalOrigin,'gmail');
 assert.ok(Number.isFinite(Date.parse(invoice.registeredAt)));
 assert.equal(invoice.notaFiscalPdf.storage.sha256,sha(bytes));
 const originalPdf=await registeredFiscalPdf(db,new Request('http://localhost/nf-pdf',{method:'POST',body:JSON.stringify({recordKey:s.key})}));
 assert.equal(originalPdf.status,200);
 assert.deepEqual(Buffer.from(await originalPdf.arrayBuffer()),bytes);
 await reconcileInboxPending(db,transport);assert.equal(parent(id),folders['Concluídas']);
 const replay='d5-chat',chatId='d5-chat-pdf';
 pack(replay,job('d5-chat-request','pre-cadastrar-nf',{fileId:chatId,sha256:sha(bytes),notaPreparada},'chat'),{id:chatId,bytes});
 await preview();
 assert.equal(parent(replay),folders['Concluídas']);
 assert.equal(result(replay).recordKey,s.key);
 assert.deepEqual(await readDoc('empenhos',s.empenho),received);
});
await check('D5 bad ficha, insufficient saldo and a return are visible, not posted',async()=>{
 const s=await scenario(scope,'980021','D5LOW',{queue:false,staging:false,available:1,price:'7',total:'14.00'});
 const base={versao:1,emitente:s.meta.emitente,destinatario:s.meta.destinatario,serie:'1',numero:'980021',data:s.meta.data,total:s.meta.total,
  itens:s.meta.itens.map(({description,unit,quantity,price})=>({description,unit,quantity,price,subtotal:s.meta.total}))};
 // Bad ficha has a separate PDF digest and must never fall through to OCR.
 const bad=await scenario(scope,'980022','D5BAD',{queue:false,staging:false,available:10,price:'9',total:'18.00'});
 const ret=await scenario(scope,'980023','D5RETURN',{queue:false,staging:false,available:10,price:'11',total:'22.00'});
 const retorno={...base,versao:2,numero:'980023',total:ret.meta.total,
  itens:ret.meta.itens.map(({description,unit,quantity,price})=>({description,unit,quantity,price,subtotal:ret.meta.total})),
  operacao:{tipo:'0',finalidade:'4',natureza:'DEVOL VENDAS COMBUSTIVEL',cfops:['1662']}};
 for(const [id,fixture,data] of [['d5-low',s,base],['d5-bad',bad,{...base,numero:'980022',total:'99.00'}],['d5-return',ret,retorno]]){
  const fileId=id+'-pdf';
  pack(id,job(id+'-req','pre-cadastrar-nf',{fileId,sha256:sha(fixture.bytes),notaPreparada:data},'gmail'),{id:fileId,bytes:fixture.bytes});
 }
 await runInboxCycle(db,request,transport,{previewOnly:true});
 const panel=firestoreFiscalPanel(db,request,async()=>transport,true);
 const rows=await panel.list(scope);
 assert.match(rows.find(p=>p.chave===result('d5-low').queueId).conflitos.join(' '),/saldo/i);
 assert.match(rows.find(p=>p.chave===result('d5-bad').queueId).conflitos.join(' '),/soma/i);
 const devolucao=rows.find(p=>p.chave===result('d5-return').queueId);
 assert.equal(devolucao.numero,'980023');
 assert.equal(devolucao.resultado,'revisao');
 assert.equal(devolucao.candidatos.length,0);
 assert.match(devolucao.conflitos.join(' '),/devolução/i);
 for(const fixture of [s,bad,ret]){
  assert.equal(await readDoc('invoices',fixture.key),undefined);
  assert.equal((await readDoc('empenhos',fixture.empenho)).items[0].received,0);
 }
});
await check('D5 shadow pilot writes only a transport receipt, never a fiscal draft, NF or balance',async()=>{
 const s=await scenario(scope,'980024','D5SHADOW',{queue:false,staging:false,available:10,price:'13',total:'26.00'});
 const id='d5-shadow',attachment='d5-shadow-pdf';
 const nf={versao:2,emitente:s.meta.emitente,destinatario:s.meta.destinatario,serie:s.meta.serie,numero:s.meta.numero,data:s.meta.data,total:s.meta.total,
  itens:s.meta.itens.map(({description,unit,quantity,price})=>({description,unit,quantity,price,subtotal:s.meta.total})),
  operacao:{tipo:'1',finalidade:'1',natureza:'Venda de mercadorias',cfops:['5102']}};
 const pkg=prepareFiscalEnvelope({...scope,packageId:id,origin:'gmail',sourceId:'d5-shadow-msg',note:nf,pdf:s.bytes,dryRun:true},scope);
 pack(id,JSON.parse(pkg.manifest(attachment)),{id:attachment,bytes:s.bytes});
 const initial=await readDoc('empenhos',s.empenho);
 const draftCount=()=>db.transaction(tx=>tx.list('fiscalQueue')).then(rows=>rows.length);
 const count=await draftCount();
 await runInboxCycle(db,request,transport,{previewOnly:true});
 const simulated=result(id);
 assert.equal(simulated.operacao,'simular-entrada-fiscal');
 assert.equal(simulated.dados.empenho,s.empenho);
 assert.equal(simulated.dados.mapeamento[0].itemId,'A');
 assert.equal(simulated.dados.baixa,false);
 assert.equal(parent(id),folders['Concluídas']);
 assert.equal(await draftCount(),count);
 assert.equal(await readDoc('invoices',s.key),undefined);
 assert.deepEqual(await readDoc('empenhos',s.empenho),initial);
 // Same operation is forbidden outside preview even in test.
 const nonpilot='d5-shadow-denied',outPdf='d5-shadow-denied-pdf';
 pack(nonpilot,job('d5-shadow-denied-job','simular-entrada-fiscal',{fileId:outPdf,sha256:sha(s.bytes),notaPreparada:nf},'gmail'),{id:outPdf,bytes:s.bytes});
 await run();
 assert.equal(parent(nonpilot),folders.Pendentes);
 assert.match(result(nonpilot).motivo,/apenas no piloto/);
 assert.equal(await draftCount(),count);
 assert.deepEqual(await readDoc('empenhos',s.empenho),initial);
});
await check('bounded rotating window reaches later packages',async()=>{
 const ids=Array.from({length:95},(_,n)=>'pkg-'+String(n).padStart(3,'0')),seen=new Set();
 for(let n=0;n<4;n++){const window=inboxWindow(ids,n*120000);assert.equal(window.length,30);window.forEach(id=>seen.add(id));}
 assert.equal(seen.size,95);
});
console.log('INBOX: '+count+'/'+count+' scenarios passed; no real Drive, Gmail or production.');
