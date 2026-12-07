import test from 'node:test';
import assert from 'node:assert/strict';
import {consolidatedInterfaceStatus} from '../lib/server/consulta-drive/consolidadoInterface.mjs';
import {approvedOrigin,readConsentService,statusReader} from '../lib/server/consulta-drive/consentBridge.mjs';
const workspace='synthetic-workspace',ug='000001';
const env={PRISMA_CONSOLIDADO_INTERFACE:'1',PRISMA_FUNDADOR_UID:'synthetic-founder',PRISMA_WORKSPACE:workspace,PRISMA_UG:ug};
const req=(method='GET',auth='Bearer synthetic')=>new Request('https://example.invalid/api/status',{method,headers:{Authorization:auth}});
const verifyFounder=async value=>{assert.equal(value,'Bearer synthetic');return {uid:'synthetic-founder'};};
const call=(overrides={},request=req())=>consolidatedInterfaceStatus(request,{env,verifyFounder,workspace,ug,...overrides});
test('flag off, missing UID and incorrect server scope fail closed without identity lookup',async()=>{
 for(const change of [{PRISMA_CONSOLIDADO_INTERFACE:undefined},{PRISMA_CONSOLIDADO_INTERFACE:'0'},{PRISMA_FUNDADOR_UID:''},{PRISMA_WORKSPACE:'other'},{PRISMA_UG:'000002'}]){
  const res=await call({env:{...env,...change},verifyFounder:()=>assert.fail('auth should not run')});
  assert.equal(res.status,404);assert.deepEqual(await res.json(),{available:false});
 }
});
test('non-founder and incorrect UID cannot see status, including unauthenticated requests',async()=>{
 for(const status of [401,403,503]){
  const res=await call({verifyFounder:async()=>{throw Object.assign(new Error('private diagnostic'),{status});}});
  assert.equal(res.status,status);assert.deepEqual(await res.json(),{available:false});
 }
 const res=await call({verifyFounder:async()=>({uid:'other'})});
 assert.equal(res.status,403);assert.deepEqual(await res.json(),{available:false});
});
test('founder receives only pending read status, even with unapproved URL or operational flags present',async()=>{
 const res=await call({env:{...env,PRISMA_CONSENT_URL:'https://example.invalid',PRISMA_DRIVE_HOMOLOG:'1',PRISMA_FISCAL_CONFIRMATION:'1'}});
 assert.equal(res.status,200);assert.equal(res.headers.get('cache-control'),'private, no-store');assert.equal(res.headers.get('vary'),'Authorization');
 assert.deepEqual(await res.json(),{available:true,state:'configuration-pending',scheduleEnabled:false,lastConfirmedPublication:null});
});
test('no write method can invoke authorization or change state',async()=>{
 for(const method of ['POST','PUT','PATCH','DELETE']){
  const res=await call({verifyFounder:()=>assert.fail('write method must not run')},req(method));
  assert.equal(res.status,405);assert.deepEqual(await res.json(),{available:false});
 }
});

const origin='https://emprovex-drive-homolog-consent-123.southamerica-east1.run.app';
const approved={...env,PRISMA_CONSOLIDADO_SERVICE_APPROVED:'1',PRISMA_CONSOLIDADO_PROJECT_NUMBER:'123',PRISMA_CONSOLIDADO_CONSENT_ORIGIN:origin};
test('approved origin and verified status are both mandatory; no redirect or user-selected origin',async()=>{
 for(const value of ['https://example.invalid',origin+'/x',origin+'?next=x',origin+'.example.invalid',origin.replace('https:','http:'),origin.replace('-123.','-999.')] ){
  const cfg={...approved,PRISMA_CONSOLIDADO_CONSENT_ORIGIN:value};
  assert.equal(approvedOrigin(cfg),null);
  const r=await call({env:cfg,probe:()=>assert.fail('unapproved origin must not be contacted')});
  assert.equal((await r.json()).state,'configuration-pending');
 }
 for(const probe of [async()=>null,async()=>{throw Error('unavailable');},async()=>({state:'authorized',oauthMode:'bad'})]){
  const r=await call({env:approved,probe});
  assert.deepEqual(await r.json(),{available:true,state:'configuration-pending',scheduleEnabled:false,lastConfirmedPublication:null});
 }
 const external=await call({env:approved,verifyFounder:async()=>({uid:'other'}),probe:()=>assert.fail('unauthorized status call')});
 assert.equal(external.status,403);
});
test('founder receives exact approved start only when consent needed; no auto scheduling',async()=>{
 for(const state of ['authorization-pending','authorized','needs-reconnect']){
  const r=await call({env:approved,probe:async input=>{
   assert.equal(input.origin,origin);assert.equal(input.founder,'synthetic-founder');
   return {state,oauthMode:'testing',consentUrl:'https://example.invalid',scheduleEnabled:true,refresh_token:'never-return'};
  }});
  const v=await r.json();
  assert.deepEqual(v,{available:true,state,scheduleEnabled:false,lastConfirmedPublication:null,scope:'homologacao',oauthMode:'testing',...(state!=='authorized'?{consentUrl:origin+'/consent/start'}:{})});
 }
});
test('IAP probe signs a short-lived JWT only for the exact status endpoint and checks scope/callback',async()=>{
 const valid={schemaVersion:1,source:'synthetic-only',founder:'synthetic-founder',workspace:'emprovex-drive-homolog',ug:'000001',callback:origin+'/consent/callback',state:'authorized',oauthMode:'testing',scheduleEnabled:false};
 async function probe(overrides={},httpStatus=200){
  let calls=0;
  const result=await readConsentService({env:approved,origin,founder:valid.founder,now:()=>1000000,tokenProvider:async()=> 'synthetic-runtime-token',fetcher:async(url,opts)=>{
   calls++;
   assert.equal(opts.redirect,'error');
   if(calls===1){
    assert.equal(url,'https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/'+statusReader+':signJwt');
    assert.equal(opts.headers.Authorization,'Bearer synthetic-runtime-token');
    const p=JSON.parse(JSON.parse(opts.body).payload);
    assert.deepEqual(p,{iss:statusReader,sub:statusReader,aud:origin+'/consent/status',iat:1000,exp:1120});
    return Response.json({signedJwt:'synthetic.jwt.signature'});
   }
   assert.equal(url,origin+'/consent/status');assert.equal(opts.method,'GET');assert.equal(opts.headers.Authorization,'Bearer synthetic.jwt.signature');
   return Response.json({...valid,...overrides},{status:httpStatus});
  }});
  assert.equal(calls,2);return result;
 }
 assert.deepEqual(await probe(),{state:'authorized',oauthMode:'testing'});
 for(const overrides of [{founder:'other'},{workspace:'operational'},{ug:'999999'},{callback:'https://example.invalid/consent/callback'},{scheduleEnabled:true},{source:'real'},{state:'unknown'}])assert.equal(await probe(overrides),null);
 assert.equal(await probe({},403),null);
});
