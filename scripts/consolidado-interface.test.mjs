import test from 'node:test';
import assert from 'node:assert/strict';
import {consolidatedInterfaceStatus} from '../lib/server/consulta-drive/consolidadoInterface.mjs';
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
