import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {generateKeyPairSync,sign} from 'node:crypto';
import {consentService,verifyIapAssertion,saveGrant,readStoredGrant} from './consent-server.mjs';
import {runtime,service} from './server.mjs';
import {statusReader} from '../../lib/server/consulta-drive/consentBridge.mjs';
import {connect,scope as driveScope} from './drive.mjs';
import {hash} from './job.mjs';
const env={K_SERVICE:'synthetic',K_REVISION:'synthetic',PRISMA_CONSENT_ENABLED:'1',PRISMA_DRIVE_HOMOLOG:'1',PRISMA_DRIVE_PILOT:'synthetic-only',PRISMA_WORKSPACE:'emprovex-drive-homolog',PRISMA_UG:'000001',PRISMA_FUNDADOR_UID:'founder-test',PRISMA_DRIVE_ACCOUNT_EMAIL:'founder@example.invalid',PRISMA_PUBLISHER_JOURNAL_BUCKET:'emprovex-drive-homolog-publisher-test'};
const scope={founder:env.PRISMA_FUNDADOR_UID,workspace:env.PRISMA_WORKSPACE,ug:env.PRISMA_UG};
const config={schemaVersion:1,source:'synthetic-only',scope,accountEmail:env.PRISMA_DRIVE_ACCOUNT_EMAIL,iapAudience:'/projects/123/locations/southamerica-east1/services/emprovex-drive-homolog-consent',redirectUri:'https://example.invalid/consent/callback',clientId:'synthetic.apps.googleusercontent.com',clientSecret:'synthetic-secret',oauthMode:'testing',consentBucket:'emprovex-drive-homolog-consent-test',journalBucket:env.PRISMA_PUBLISHER_JOURNAL_BUCKET,grantSecret:'projects/gen-lang-client-0982077967/secrets/emprovex-drive-homolog-grant'};
const clock=Date.now(),{privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
function assertion(overrides={}){
 const encode=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
 const header=encode({alg:'ES256',kid:'synthetic-key'});
 const payload=encode({iss:'https://cloud.google.com/iap',aud:config.iapAudience,sub:'founder-subject',email:config.accountEmail,iat:Math.floor(clock/1000),exp:Math.floor(clock/1000)+600,...overrides});
 const msg=header+'.'+payload;
 return msg+'.'+sign('sha256',Buffer.from(msg),{key:privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url');
}
const verifyKeys=async()=>Response.json({'synthetic-key':publicKey.export({type:'spki',format:'pem'})});
function memory(){const rows=new Map();return {rows,read:async k=>rows.get(k),reserve:async(k,v)=>{if(!rows.has(k))rows.set(k,structuredClone(v));return rows.get(k);}};}
async function listen(t,server){server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>server.close());return 'http://127.0.0.1:'+server.address().port;}
async function setup(t,options={}){
 const origin='https://emprovex-drive-homolog-consent-123.southamerica-east1.run.app';
 const cfg=options.bridge?{...config,redirectUri:origin+'/consent/callback'}:config;
 const localEnv=options.bridge?{...env,PRISMA_CONSOLIDADO_SERVICE_APPROVED:'1',PRISMA_CONSOLIDADO_PROJECT_NUMBER:'123',PRISMA_CONSOLIDADO_CONSENT_ORIGIN:origin}:env;
 const state=memory(),records=memory(),files=new Map();let grant,exchanges=0,renewals=0,stored=0,fail=options.fail||'',seq=0;
 const binding=hash(JSON.stringify([scope.founder,scope.workspace,scope.ug]));
 const permissions=[{type:'user',role:'owner'}];
 const fetcher=async(url,opts={})=>{
  const u=new URL(url);
  if(u.hostname==='oauth2.googleapis.com'){
   renewals++;assert.equal(opts.body.get('grant_type'),'refresh_token');
   assert.equal(opts.body.get('refresh_token'),'synthetic-refresh');
   return fail==='revoked'?Response.json({error:'invalid_grant'},{status:400}):Response.json({access_token:'synthetic-access-'+renewals,scope:driveScope});
  }
  assert.equal(u.hostname,'www.googleapis.com');assert.match(opts.headers.Authorization,/^Bearer synthetic-access-/);
  if(u.pathname.endsWith('/about'))return Response.json({user:{emailAddress:fail==='account'?'wrong@example.invalid':config.accountEmail}});
  if(u.pathname.endsWith('/generateIds'))return Response.json({ids:['id-'+(++seq),'id-'+(++seq)]});
  if(u.pathname==='/drive/v3/files'&&opts.method==='POST'){
   if(fail==='folder')return new Response(null,{status:503});
   const meta=JSON.parse(opts.body);assert.equal(meta.name,'Consulta');assert.equal(meta.appProperties.prismaBinding,binding);
   if(files.has(meta.id))return new Response(null,{status:409});
   files.set(meta.id,{meta});return Response.json({id:meta.id});
  }
  if(u.pathname.startsWith('/upload/')){
   const parts=String(opts.body).split('\r\n'),meta=JSON.parse(parts[3]),content=parts[7];
   if(files.has(meta.id))return new Response(null,{status:409});
   files.set(meta.id,{meta,content});return Response.json({id:meta.id});
  }
  const id=u.pathname.split('/').at(-1),f=files.get(id);assert.ok(f,'unknown file');
  if(u.searchParams.get('alt')==='media')return new Response(f.content);
  return Response.json({...f.meta,ownedByMe:true,trashed:false,permissions});
 };
 const openDrive=oauth=>connect(oauth,fetcher);
 const srv=consentService({env:localEnv,loadConfig:async()=>cfg,readGrant:async()=>{if(fail==='read-grant')throw Error('simulated');return grant??null;},
  identify:(jwt,c)=>verifyIapAssertion(jwt,c,{fetcher:verifyKeys,now:()=>clock}),
  journal:async()=>state,openDrive,now:()=>options.expired?clock+700000:clock,
  exchange:async(url,opts)=>{
   exchanges++;assert.equal(url,'https://oauth2.googleapis.com/token');assert.equal(opts.body.get('grant_type'),'authorization_code');assert.equal(opts.body.get('redirect_uri'),cfg.redirectUri);assert.ok(opts.body.get('code_verifier'));
   if(fail==='exchange')return Response.json({error:'invalid_grant'},{status:400});
   return Response.json({scope:driveScope,refresh_token:'synthetic-refresh'});
  },
  store:async(c,value)=>{assert.equal(c.grantSecret,config.grantSecret);if(fail==='store')throw Error('simulated');stored++;grant=structuredClone(value);}
 });
 const base=await listen(t,srv);
 const get=(path,jwt=assertion(),cookie)=>fetch(base+path,{redirect:'manual',headers:{'x-goog-iap-jwt-assertion':jwt,...(cookie?{cookie}:{})}});
 const start=async()=>{
  const r=await get('/consent/start');assert.equal(r.status,303);
  const url=new URL(r.headers.get('location'));assert.equal(url.hostname,'accounts.google.com');assert.equal(url.searchParams.get('access_type'),'offline');assert.equal(url.searchParams.get('scope'),driveScope);assert.equal(url.searchParams.get('code_challenge_method'),'S256');
  const cookie=r.headers.get('set-cookie');assert.match(cookie,/Secure; HttpOnly; SameSite=Lax/);
  const stateValue=url.searchParams.get('state');
  const tx=[...state.rows.values()].find(v=>v.state===stateValue);
  assert.equal(Buffer.from(hash(tx.verifier),'hex').toString('base64url'),url.searchParams.get('code_challenge'));
  return {path:'/consent/callback?state='+stateValue+'&code=synthetic-code',cookie:cookie.split(';')[0],state:stateValue};
 };
 const publish=async()=>{
  const scheduled=new Date(clock);scheduled.setUTCHours(1,0,0,0);if(+scheduled>clock)scheduled.setUTCDate(scheduled.getUTCDate()-1);
  const s=service(runtime({env,loadGrant:async()=>grant,openDrive,journal:async()=>records}),()=>clock);
  const pubBase=await listen(t,s);
  return ()=>fetch(pubBase+'/publish',{method:'POST',headers:{'x-cloudscheduler-scheduletime':scheduled.toISOString()}});
 };
 return {get,start,publish,state,files,records,stats:()=>({exchanges,renewals,stored,grant}),setFail:f=>{fail=f;}};
}
test('signed founder identity: wrong audience, email, expiry, signature and missing assertion rejected',async t=>{
 const s=await setup(t);
 for(const jwt of [assertion({aud:'wrong'}),assertion({email:'wrong@example.invalid'}),assertion({exp:0}),assertion().slice(0,-5)+'AAAAA','']){
  assert.ok([400,403].includes((await s.get('/consent/start',jwt)).status));
 }
 assert.equal(s.state.rows.size,0);assert.equal(s.stats().stored,0);
 assert.equal((await s.get('/publish')).status,404);
});
test('callback invalid state, different session, missing cookie and expiry never exchange',async t=>{
 const s=await setup(t),a=await s.start();
 assert.equal((await s.get(a.path,assertion({sub:'other-subject'}),a.cookie)).status,400);
 assert.equal((await s.get(a.path)).status,400);
 assert.equal((await s.get(a.path.replace(a.state,'A'.repeat(43)),assertion(),a.cookie)).status,400);
 const tx=[...s.state.rows.values()].find(v=>v.state===a.state);tx.until=clock-1;
 assert.equal((await s.get(a.path,assertion(),a.cookie)).status,400);
 assert.equal(s.stats().exchanges,0);assert.equal(s.stats().stored,0);
});
test('one consent, atomic replay rejection, real publisher contract with simulated Drive renewals',async t=>{
 const s=await setup(t),a=await s.start();
 const results=await Promise.all([s.get(a.path,assertion(),a.cookie),s.get(a.path,assertion(),a.cookie)]);
 assert.deepEqual(results.map(r=>r.status).sort(),[303,400]);
 assert.equal(s.stats().exchanges,1);assert.equal(s.stats().stored,1);
 assert.equal(s.stats().grant.scope.workspace,'emprovex-drive-homolog');assert.equal(s.stats().grant.scope.input,undefined);
 assert.equal((await s.get(a.path,assertion(),a.cookie)).status,400);
 assert.equal(s.stats().exchanges,1);
 assert.ok(!JSON.stringify([...s.state.rows.values()]).includes('synthetic-refresh'));
 const post=await s.publish();assert.equal((await post()).status,200);
 const docs=[...s.files.values()].filter(f=>f.content);
 assert.equal(docs.length,2);
 assert.equal(JSON.parse(docs[0].content).workspaceId,'emprovex-drive-homolog');
 assert.equal(JSON.parse(docs[1].content).sha256,hash(docs[0].content));
 assert.equal((await post()).status,200);
 assert.equal([...s.files.values()].filter(f=>f.content).length,2);
 assert.equal(s.stats().renewals,3);assert.equal(s.stats().exchanges,1);
 s.setFail('revoked');assert.equal(await (await post()).text(),'CONSENTIMENTO_REVOGADO_OU_EXPIRADO');
});
for(const failure of ['exchange','account','folder','store']){
 test('failure '+failure+' leaves no committed renewal credential; consumed callback cannot replay',async t=>{
  const s=await setup(t,{fail:failure}),a=await s.start();
  assert.equal((await s.get(a.path,assertion(),a.cookie)).status,400);
  assert.equal(s.stats().stored,0);assert.equal(s.stats().grant,undefined);
  assert.equal((await s.get(a.path,assertion(),a.cookie)).status,400);
  assert.equal(s.stats().exchanges,1);
 });
}
test('publisher refuses operational scope and missing grant without opening Drive',async()=>{
 const bad=runtime({env:{...env,PRISMA_WORKSPACE:'hgesm-aprov'},loadGrant:async()=>assert.fail('grant read'),openDrive:async()=>assert.fail('Drive')});
 await assert.rejects(bad.load(),/ESCOPO_PILOTO_INVALIDO/);
 const missing=runtime({env,loadGrant:async()=>{throw Error('not mounted');},openDrive:async()=>assert.fail('Drive')});
 await assert.rejects(missing.load(),/CONSENTIMENTO_AUSENTE/);
});

test('Secret Manager writer uses dedicated secret and service identity; no browser return of grant',async()=>{
 const grant={schemaVersion:1,oauth:{refresh_token:'synthetic-only'}};
 let called=0;
 const result=await saveGrant(config,grant,{tokenProvider:async()=> 'synthetic-service-token',fetcher:async(url,options)=>{
  called++;assert.equal(url,'https://secretmanager.googleapis.com/v1/'+config.grantSecret+':addVersion');
  assert.equal(options.headers.Authorization,'Bearer synthetic-service-token');assert.equal(options.method,'POST');
  assert.deepEqual(JSON.parse(Buffer.from(JSON.parse(options.body).payload.data,'base64').toString()),grant);
  return Response.json({name:config.grantSecret+'/versions/1'});
 }});
 assert.equal(called,1);assert.equal(result,undefined);
 await assert.rejects(saveGrant(config,grant,{tokenProvider:async()=> 'synthetic-service-token',fetcher:async()=>new Response(null,{status:403})}),/ARMAZENAMENTO_INDISPONIVEL/);
});

test('protected status proves persisted grant, refresh and private folder; reader cannot start consent',async t=>{
 const s=await setup(t,{bridge:true}),reader=assertion({email:statusReader,sub:'status-reader'});
 const status=async()=>{const r=await s.get('/consent/status',reader);assert.equal(r.status,200);return r.json();};
 assert.equal((await s.get('/consent/status')).status,403);
 assert.equal((await s.get('/consent/start',reader)).status,403);
 assert.equal((await s.get('/consent/status?redirect=other',reader)).status,400);
 assert.equal((await status()).state,'authorization-pending');assert.equal(s.stats().renewals,0);
 const a=await s.start();
 assert.equal((await s.get(a.path,assertion(),a.cookie)).status,303);
 const v=await status();
 assert.deepEqual(v,{schemaVersion:1,source:'synthetic-only',founder:scope.founder,workspace:scope.workspace,ug:scope.ug,callback:'https://emprovex-drive-homolog-consent-123.southamerica-east1.run.app/consent/callback',state:'authorized',oauthMode:'testing',scheduleEnabled:false});
 assert.equal(s.stats().exchanges,1);assert.equal(s.stats().renewals,2);
 assert.equal([...s.files.values()].filter(x=>x.content).length,0);
 s.setFail('revoked');assert.equal((await status()).state,'needs-reconnect');
 s.setFail('read-grant');assert.equal((await s.get('/consent/status',reader)).status,400);
});
test('protected status is not exposed for a service without the explicit bridge approval',async t=>{
 const s=await setup(t);
 assert.equal((await s.get('/consent/status',assertion({email:statusReader}))).status,400);
});
test('status secret reader distinguishes missing latest version from unready secret and never exposes grant',async()=>{
 const endpoint='https://secretmanager.googleapis.com/v1/'+config.grantSecret;
 const tokenProvider=async()=> 'synthetic-service-token';
 let calls=0;
 const fetcher=async(url,opts)=>{
  calls++;assert.equal(opts.headers.Authorization,'Bearer synthetic-service-token');assert.equal(opts.redirect,'error');
  if(url===endpoint)return Response.json({name:config.grantSecret});
  assert.equal(url,endpoint+'/versions/latest:access');return new Response(null,{status:404});
 };
 assert.equal(await readStoredGrant(config,{fetcher,tokenProvider}),null);assert.equal(calls,2);
 await assert.rejects(readStoredGrant(config,{tokenProvider,fetcher:async()=>new Response(null,{status:404})}),/ARMAZENAMENTO_INDISPONIVEL/);
});
