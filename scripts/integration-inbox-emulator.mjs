// Real Firestore emulator, simulated Google REST responses, no external connection.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {registerHooks} from 'node:module';
import {existsSync,readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {gate,scenario,seed,read} from './prisma-fiscal-emulator-fixtures.mjs';
import {connect} from '../ops/consulta-drive/drive.mjs';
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
const {runInboxCycle,reconcileInboxPending}=await import('../lib/server/consulta-drive/inboxProcessor.ts');
const {confirmDraft}=await import('../lib/server/consulta-drive/fiscalIntake.ts');
const scope={uid:'integration-test-uid',workspace:'integration-demo',ug:'000001'};
const db=await FiscalFirestore.open(scope),request=new Request('http://localhost/integration',{method:'POST'});
const sha=b=>createHash('sha256').update(b).digest('hex');
const folders={Entrada:'inbox-test',Pendentes:'pending-test','Concluídas':'done-test'};
const folderMime='application/vnd.google-apps.folder';
const binding='integration-test-binding',store=new Map();
let seq=0,failMove=false,failWrite=false;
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
 if(u.searchParams.get('alt')==='media')return new Response(new Uint8Array(file.bytes));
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
console.log('INBOX: '+count+'/'+count+' scenarios passed; no real Drive, Gmail or production.');
