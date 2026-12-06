import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createRuntimeProducer} from './producer.mjs';
import {connect,scope as driveScope} from './drive.mjs';
import {service} from './server.mjs';
import {hash} from './job.mjs';

const env={PRISMA_DRIVE_HOMOLOG:'1',PRISMA_WORKSPACE:'hgesm-aprov',PRISMA_UG:'160416',PRISMA_FUNDADOR_UID:'synthetic-founder',K_SERVICE:'synthetic',K_REVISION:'synthetic'};
const scope={founder:env.PRISMA_FUNDADOR_UID,workspace:env.PRISMA_WORKSPACE,ug:env.PRISMA_UG,input:'in',output:'out'};
const prefix='projects/demo-emprovex-security/databases/(default)/documents/workspaces/'+scope.workspace;
const sv=stringValue=>({stringValue}),iv=integerValue=>({integerValue:String(integerValue)});
const when='2026-12-06T01:00:00Z', clock=Date.parse(when)+1000;
function fixture(){
 let unavailable=false,scopeActive=true,refreshes=0,revoked=false;
 const requests=[],files=new Map(),records=new Map(),order=[];
 const doc=(path,fields)=>({name:prefix+path,fields});
 const fetcher=async(url,opts)=>{
  assert.equal(opts.headers.Authorization,'Bearer synthetic-server');
  assert.ok(url.startsWith('https://firestore.googleapis.com/v1/projects/demo-emprovex-security/databases/(default)/documents/workspaces/hgesm-aprov'));
  requests.push(url);
  const u=new URL(url),path=u.pathname.split('/').at(-1);
  if(path===scope.workspace)return Response.json(doc('',{ug:sv(scope.ug),status:sv(scopeActive?'active':'suspended')}));
  if(path==='invoices'&&unavailable)return new Response(null,{status:503});
  if(path==='empenhos'){
   if(!u.searchParams.has('pageToken'))return Response.json({documents:[doc('/empenhos/NE1',{id:sv('NE1'),supplier:sv('Sintético'),items:{arrayValue:{values:[{mapValue:{fields:{id:sv('1'),quantity:iv(12),received:iv(3),unitPrice:iv(5)}}}]}}})],nextPageToken:'next'});
   assert.equal(u.searchParams.get('pageToken'),'next');
   return Response.json({documents:[doc('/empenhos/NE2',{id:sv('NE2'),supplier:sv('Sintético')})]});
  }
  return Response.json({documents:[]});
 };
 const producer=createRuntimeProducer({env,project:'demo-emprovex-security',database:'(default)',fetcher,tokenProvider:async()=> 'synthetic-server',now:()=>new Date(clock)});
 const binding=hash(JSON.stringify([scope.founder,scope.workspace,scope.ug]));
 const drive=async()=>connect({client_id:'synthetic',client_secret:'synthetic',refresh_token:'synthetic'},async(url,opts={})=>{
  if(url.startsWith('https://oauth2.googleapis.com/')){
   refreshes++;
   assert.equal(opts.body.get('grant_type'),'refresh_token');
   return revoked?Response.json({error:'invalid_grant'},{status:400}):Response.json({access_token:'synthetic-'+refreshes,scope:driveScope});
  }
  assert.match(opts.headers.Authorization,/^Bearer synthetic-/);
  const u=new URL(url);
  if(u.pathname.endsWith('/generateIds'))return Response.json({ids:['data-'+refreshes,'manifest-'+refreshes]});
  if(u.hostname==='www.googleapis.com'&&u.pathname.startsWith('/upload/')){
   const parts=String(opts.body).split('\r\n'),meta=JSON.parse(parts[3]),content=parts[7];
   if(files.has(meta.id))return new Response(null,{status:409});
   files.set(meta.id,{meta,content});order.push(meta.name);return Response.json({id:meta.id});
  }
  const id=u.pathname.split('/').at(-1);
  const permissions=[{type:'user',role:'owner'}];
  if(id==='in'||id==='out')return Response.json({id,name:id==='in'?'Entrada':'Consulta',mimeType:'application/vnd.google-apps.folder',ownedByMe:true,trashed:false,permissions,appProperties:{prismaBinding:binding}});
  const f=files.get(id);assert.ok(f,'unexpected Drive lookup '+id);
  return u.searchParams.get('alt')==='media'?new Response(f.content):Response.json({...f.meta,ownedByMe:true,trashed:false,permissions});
 });
 const deps={enabled:true,async load(){return {scope,...producer,drive,journal:{read:async k=>records.get(k),reserve:async(k,r)=>{if(!records.has(k))records.set(k,r);return records.get(k);}}};}};
 return {producer,deps,requests,files,order,refreshes:()=>refreshes,unavailable:()=>{unavailable=true;},suspend:()=>{scopeActive=false;},revoke:()=>{revoked=true;}};
}
async function start(t,s){
 const server=service(s.deps,()=>clock);server.listen(0,'127.0.0.1');await once(server,'listening');
 t.after(()=>server.close());
 return ()=>fetch('http://127.0.0.1:'+server.address().port+'/publish',{method:'POST',headers:{'x-cloudscheduler-scheduletime':when}});
}
test('22h runtime bridge: two pages, canonical bytes, manifest last, offline renew and replay',async t=>{
 const s=fixture(),post=await start(t,s);
 assert.equal((await post()).status,200);
 const [data,manifest]=[...s.files.values()];
 assert.equal(JSON.parse(data.content).records.empenhos.length,2);
 assert.equal(JSON.parse(data.content).records.empenhos[0].items[0].saldoQuantidade,9);
 assert.equal(JSON.parse(manifest.content).sha256,hash(data.content));
 assert.ok(s.order.at(-1).endsWith('-manifest.json'));
 assert.equal((await post()).status,200);assert.equal(s.refreshes(),2);assert.equal(s.files.size,2);
 s.revoke();assert.equal(await (await post()).text(),'CONSENTIMENTO_REVOGADO_OU_EXPIRADO');
});
test('runtime bridge rejects forged scope before business reads and blocks inactive workspace or partial source',async t=>{
 const s=fixture();assert.equal(await s.producer.authorize({...scope,ug:'000000'}),false);assert.equal(s.requests.length,0);
 const post=await start(t,s);
 s.unavailable();assert.equal(await (await post()).text(),'PROJECAO_INCOMPLETA');assert.equal(s.files.size,0);
 s.suspend();assert.equal(await (await post()).text(),'ESCOPO_NEGADO');
});
