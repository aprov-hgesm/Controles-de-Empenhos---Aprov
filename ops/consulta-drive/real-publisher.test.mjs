import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {runManual,realRuntime,realPublisher,fetchProjection} from './real-publisher.mjs';
import {realProfile} from './real-profile.mjs';
import {validateConfig} from './consent-server.mjs';
import {realSource} from '../../lib/server/consulta-drive/realSource.mjs';
import {manualPublication} from '../../lib/server/consulta-drive/manualBridge.mjs';
import {consolidatedInterfaceStatus} from '../../lib/server/consulta-drive/consolidadoInterface.mjs';
import {createRuntimeProducer} from './producer.mjs';
import {hash} from './job.mjs';
import {WORKSPACE,UG,SOURCE,PROJECT_NUMBER,PUBLISHER_EMAIL,sourcePath,localDay} from '../../lib/server/consulta-drive/realContract.mjs';

const now=Date.parse('2026-06-01T21:23:45.000Z'),iso=new Date(now).toISOString(),day=localDay(now);
const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',id2='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const app='https://emprovex-fixture-'+PROJECT_NUMBER+'.southamerica-east1.run.app';
const publisher='https://emprovex-drive-aprov-publisher-'+PROJECT_NUMBER+'.southamerica-east1.run.app';
const consent='https://emprovex-drive-aprov-consent-'+PROJECT_NUMBER+'.southamerica-east1.run.app';
const env={K_SERVICE:'fixture',K_REVISION:'fixture',PRISMA_CONSOLIDADO_REAL:'1',PRISMA_CONSOLIDADO_SOURCE:SOURCE,PRISMA_CONSOLIDADO_MANUAL:'1',PRISMA_CONSOLIDADO_INTERFACE:'1',PRISMA_WORKSPACE:WORKSPACE,PRISMA_UG:UG,PRISMA_FUNDADOR_UID:'fixture-founder',PRISMA_CONSOLIDADO_PROJECT_NUMBER:PROJECT_NUMBER,PRISMA_CONSOLIDADO_APP_ORIGIN:app,PRISMA_CONSOLIDADO_PUBLISHER_ORIGIN:publisher,PRISMA_CONSOLIDADO_CONSENT_ORIGIN:consent,PRISMA_CONSOLIDADO_SERVICE_APPROVED:'1',PRISMA_CONSOLIDADO_PUBLISHER_SUB:'1234567',PRISMA_CONSENT_ENABLED:'1',PRISMA_DRIVE_ACCOUNT_EMAIL:'fixture@example.invalid',PRISMA_PUBLISHER_JOURNAL_BUCKET:'emprovex-drive-aprov-publisher-fixture'};
const scope={founder:'fixture-founder',workspace:WORKSPACE,ug:UG,output:'fixture-folder'};
const grant={schemaVersion:1,source:SOURCE,scope,journalBucket:env.PRISMA_PUBLISHER_JOURNAL_BUCKET,accountEmail:env.PRISMA_DRIVE_ACCOUNT_EMAIL,oauthMode:'production',oauth:{client_id:'fixture.apps.googleusercontent.com',client_secret:'fixture-only',refresh_token:'fixture-only'}};
const identity={email:PUBLISHER_EMAIL,sub:'1234567'};
const domains=['empenhos','invoices','cronogramas','alerts','auditEvents'];
function projection(){
 const records=Object.fromEntries(domains.map(k=>[k,k==='empenhos'?[{documentId:'fixture',supplier:'FORNECEDOR FICTICIO'}]:[]]));
 const canonicalContent=JSON.stringify({schemaVersion:1,workspaceId:WORKSPACE,ug:UG,referenceDate:day,timezone:'America/Sao_Paulo',revision:1,records});
 return {canonicalContent,manifest:{schemaVersion:1,status:'complete',workspace:WORKSPACE,ug:UG,referenceDate:day,timezone:'America/Sao_Paulo',revision:1,readStartedAt:iso,readFinishedAt:iso,sha256:hash(canonicalContent),coverage:Object.fromEntries(domains.map(k=>[k,{status:'complete',count:records[k].length}]))}};
}
function memory(){const records=new Map();return {records,read:async key=>records.get(key)||null,reserve:async(key,v)=>{if(!records.has(key))records.set(key,structuredClone(v));return records.get(key);}};}
function fixture(){
 const journal=memory(),files=new Map(),counts={produce:0,renew:0,put:0},binding=hash(JSON.stringify([scope.founder,scope.workspace,scope.ug]));
 let seq=0,failManifest=false,failData=false;
 const drive={accountEmail:async()=>grant.accountEmail,folder:async(out,name,b)=>{assert.equal(out,scope.output);assert.equal(name,'Consulta');assert.equal(b,binding);},
  ids:async()=>['fixture-'+(++seq),'fixture-'+(++seq)],
  readVerified:async(file,folder,name,digest)=>{const v=files.get(file);if(!v)return null;assert.equal(v.folder,folder);assert.equal(v.name,name);assert.equal(hash(v.content),digest);return v.content;},
  put:async(file,folder,name,content)=>{counts.put++;assert.equal(folder,scope.output);if(name.endsWith('-manifest.json')&&failManifest){failManifest=false;throw Error('simulated');}if(!name.endsWith('-manifest.json')&&failData){failData=false;throw Error('simulated');}
   if(files.has(file))assert.deepEqual(files.get(file),{folder,name,content});else files.set(file,{folder,name,content});
  }};
 const deps=realRuntime({env,loadGrant:async()=>grant,openDrive:async()=>{counts.renew++;return drive;},journal:async()=>journal,produce:async()=>{counts.produce++;return projection();}});
 return {deps,files,journal,counts,failManifest:()=>{failManifest=true;},failData:()=>{failData=true;}};
}
test('real profile separates grant, consent and folder from synthetic runtime and denies another UG',()=>{
 assert.deepEqual(realProfile.validateGrant(grant,env),grant);
 for(const v of [{...grant,source:'synthetic-only'},{...grant,scope:{...scope,ug:'000001'}},{...grant,scope:{...scope,input:'backup'}},{...grant,journalBucket:'emprovex-drive-homolog-fixture'}])assert.throws(()=>realProfile.validateGrant(v,env));
 assert.throws(()=>realProfile.scope({...env,PRISMA_UG:'000001'}));
 const cfg={schemaVersion:1,source:SOURCE,scope:{founder:scope.founder,workspace:WORKSPACE,ug:UG},accountEmail:grant.accountEmail,iapAudience:'/projects/'+PROJECT_NUMBER+'/locations/southamerica-east1/services/emprovex-drive-aprov-consent',redirectUri:consent+'/consent/callback',clientId:grant.oauth.client_id,clientSecret:grant.oauth.client_secret,oauthMode:'production',consentBucket:'emprovex-drive-aprov-consent-fixture',journalBucket:grant.journalBucket,grantSecret:realProfile.grantSecret};
 assert.equal(validateConfig(cfg,env,realProfile),cfg);
 assert.throws(()=>validateConfig({...cfg,iapAudience:cfg.iapAudience.replace('aprov-consent','homolog-consent')},env,realProfile));
 assert.throws(()=>validateConfig(cfg,env));
});
test('source rejects arbitrary scope, wrong identity and disabled flag before reading any data',async()=>{
 let calls=0;const opts={env,verifyPublisher:async(token,audience)=>{assert.equal(token,'fixture.jwt.token');assert.equal(audience,app+sourcePath);return identity;},createProducer:()=>{calls++;return {authorize:async()=>true,produce:async s=>{assert.equal(s.workspace,WORKSPACE);assert.equal(s.ug,UG);assert.equal(s.referenceDate,day);return projection();}}},now:()=>now};
 const req=(suffix='',method='GET')=>new Request(app+sourcePath+suffix,{method,headers:{'X-Emprovex-Publisher-Identity':'fixture.jwt.token'}});
 for(const [r,options,expected] of [[req('?ug=000001'),opts,400],[req('?workspace=other'),opts,400],[req('','POST'),opts,405],[req(),{...opts,env:{...env,PRISMA_UG:'000001'}},404],[req(),{...opts,verifyPublisher:async()=>({...identity,sub:'other'})},403],[req(),{...opts,verifyPublisher:async()=>({...identity,email:'other@example.invalid'})},403]]){
  assert.equal((await realSource(r,options)).status,expected);
 }
 assert.equal(calls,0);const ok=await realSource(req(),opts);assert.equal(ok.status,200);assert.equal((await ok.json()).canonicalContent,projection().canonicalContent);assert.equal(calls,1);
});
test('real producer reads only fixed domains via GET and rejects foreign fiscal UG without publishing any projection',async()=>{
 const prefix='projects/demo-fixture/databases/(default)/documents/workspaces/'+WORKSPACE;
 let bad=false,requests=[];
 const fetcher=async(url,opts)=>{
  requests.push(url);assert.equal(opts.method,undefined);assert.equal(opts.headers.Authorization,'Bearer fixture-token');assert.ok(url.includes('/workspaces/'+WORKSPACE));
  const path=new URL(url).pathname.split('/').at(-1);
  if(path===WORKSPACE)return Response.json({name:prefix,fields:{ug:{stringValue:UG},status:{stringValue:'active'},authorizedEmail:{stringValue:'fixture@example.invalid'}}});
  assert.ok(domains.includes(path));
  if(path==='invoices')return Response.json({documents:[{name:prefix+'/invoices/fixture',fields:{id:{stringValue:'fixture'},fiscalUg:{stringValue:bad?'000001':UG},supplier:{stringValue:'FICTICIO'},privateField:{stringValue:'DO-NOT-EXPORT'}}}]});
  if(path==='alerts')return Response.json({documents:[
    {name:prefix+'/alerts/operational',fields:{id:{stringValue:'operational'},source:{stringValue:'EMPENHO'},title:{stringValue:'FICTICIO'}}},
    {name:prefix+'/alerts/platform',fields:{id:{stringValue:'platform'},source:{stringValue:'SISTEMA'},title:{stringValue:'DO-NOT-EXPORT'}}}
  ]});
  return Response.json({documents:[]});
 };
 const p=createRuntimeProducer({env:{...env,PRISMA_DRIVE_HOMOLOG:'1'},fetcher,tokenProvider:async()=> 'fixture-token',project:'demo-fixture',database:'(default)',expectedEmail:'fixture@example.invalid',now:()=>new Date(now)});
 const request={...scope,referenceDate:day,timezone:'America/Sao_Paulo',revision:1};
 assert.equal(await p.authorize({...request,ug:'000001'}),false);assert.equal(requests.length,0);
 const complete=await p.produce(request);assert.equal(complete.manifest.status,'complete');assert.ok(!complete.canonicalContent.includes('DO-NOT-EXPORT'));assert.equal(complete.projection.records.alerts.length,1);
 bad=true;const rejected=await p.produce(request);assert.equal(rejected.manifest.status,'incomplete');assert.equal(rejected.canonicalContent,undefined);
});
test('manual publisher renews each execution, verifies both files and retries same ID without source re-read or duplicates',async()=>{
 const s=fixture();s.failManifest();
 await assert.rejects(runManual(id,s.deps,()=>now));assert.equal(s.files.size,1);
 const result=await runManual(id,s.deps,()=>now);assert.equal(result.status,'PUBLICADO');assert.equal(result.asOf,iso);assert.equal(result.scheduleEnabled,false);
 assert.equal(s.files.size,2);assert.equal(s.counts.produce,1);assert.equal(s.counts.renew,2);
 const journal=JSON.stringify([...s.journal.records.values()]);assert.ok(!journal.includes('FORNECEDOR FICTICIO'));assert.ok(!journal.includes('canonicalContent'));
 assert.deepEqual(await runManual(id,s.deps,()=>now),result);assert.equal(s.files.size,2);assert.equal(s.counts.produce,1);
 await runManual(id2,s.deps,()=>now);assert.equal(s.files.size,4);assert.equal(s.counts.produce,2);
});
test('interruption before first data write does not generate different bytes under same ID',async()=>{
 const s=fixture();s.failData();await assert.rejects(runManual(id,s.deps,()=>now));
 await assert.rejects(runManual(id,s.deps,()=>now),/REPETICAO_SEM_ARQUIVO/);
 assert.equal(s.files.size,0);assert.equal(s.counts.produce,1);
});
test('partial or foreign projection never creates Drive files or journal content',async()=>{
 for(const change of [{manifest:{...projection().manifest,ug:'000001'}},{manifest:{...projection().manifest,status:'incomplete'}},{canonicalContent:'{}'}]){
  const s=fixture(),load=s.deps.load;
  s.deps.load=async()=>({...await load(),produce:async()=>({...projection(),...change})});
  await assert.rejects(runManual(id,s.deps,()=>now));assert.equal(s.files.size,0);assert.equal(s.journal.records.size,0);
 }
});
test('private publisher accepts only manual route; source client uses identity token not a Firestore token',async t=>{
 const s=fixture(),srv=realPublisher(s.deps,()=>now);srv.listen(0,'127.0.0.1');await once(srv,'listening');t.after(()=>srv.close());
 const base='http://127.0.0.1:'+srv.address().port;
 assert.equal((await fetch(base+'/publish',{method:'POST'})).status,404);
 const post=await fetch(base+'/publish/manual',{method:'POST',body:JSON.stringify({requestId:id})});assert.equal(post.status,200);assert.equal((await post.json()).status,'PUBLICADO');
 assert.deepEqual(await fetchProjection(env,{getToken:async aud=>{assert.equal(aud,app+sourcePath);return 'fixture.jwt.token';},fetcher:async(url,opts)=>{assert.equal(url,app+sourcePath);assert.equal(opts.method,'GET');assert.equal(opts.headers['X-Emprovex-Publisher-Identity'],'fixture.jwt.token');return Response.json(projection());}}),projection());
});
test('manual app endpoint authorizes only founder and confirmed consent, never forwards caller token or scope',async()=>{
 const req=body=>new Request(app+'/api/admin/consulta-drive/consolidado-manual',{method:'POST',headers:{Authorization:'Bearer fixture-founder'},body:JSON.stringify(body)});
 let calls=0;const opts={env,verifyFounder:async()=>({uid:scope.founder}),probe:async()=>({state:'authorized'}),getToken:async aud=>{assert.equal(aud,publisher);return 'fixture.service.token';},fetcher:async(url,options)=>{calls++;assert.equal(url,publisher+'/publish/manual');assert.equal(options.headers.Authorization,'Bearer fixture.service.token');assert.deepEqual(JSON.parse(options.body),{requestId:id});return Response.json({status:'PUBLICADO',requestId:id,referenceDate:day,asOf:iso,scheduleEnabled:false});}};
 for(const [body,change,code] of [[{requestId:id},{verifyFounder:async()=>({uid:'other'})},403],[{requestId:id,ug:'000001'},{},400],[{requestId:id},{probe:async()=>({state:'needs-reconnect'})},409],[{requestId:id},{env:{...env,PRISMA_CONSOLIDADO_MANUAL:'0'}},404]]){
  assert.equal((await manualPublication(req(body),{...opts,...change})).status,code);
 }
 assert.equal(calls,0);const result=await manualPublication(req({requestId:id}),opts);assert.equal(result.status,200);assert.equal((await result.json()).scheduleEnabled,false);assert.equal(calls,1);
 const status=await consolidatedInterfaceStatus(new Request(app+'/status'),{env,verifyFounder:opts.verifyFounder,workspace:WORKSPACE,ug:UG,probe:opts.probe});
 // probe must return validated OAuth mode before showing a link or enabling manual generation
 assert.equal((await status.json()).state,'configuration-pending');
});
