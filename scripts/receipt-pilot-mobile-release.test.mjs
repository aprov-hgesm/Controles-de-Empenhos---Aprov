import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {credentialsForIdentity,mayEnrollAdditionalDevice,signingOptions,registrationOptions,registrationChallenge} from '../lib/server/receipt-pilot/passkey.mjs';
const owner={uid:'founder-fixture',email:'founder@example.invalid',memberId:'homologacao-fundador-slot-1'};
const primary={...owner,id:'credential-one',publicKey:'fixture-primary',counter:1,transports:['internal']};
const second={...owner,id:'credential-two',publicKey:'fixture-second',counter:0,transports:['internal']};
const now=1700000000000;
const enrollment={synthetic:true,memberIsPilot:true,email:owner.email,allowedEmails:[owner.email],authTime:now/1000-1,now,credentialCount:1};
test('device registry preserves primary and second passkey, never accepts another Google identity',async()=>{
 const list=credentialsForIdentity({...primary,additionalCredentials:{second}},owner);
 assert.deepEqual(list.map(c=>c.id),[primary.id,second.id]);
 assert.throws(()=>credentialsForIdentity({...primary,additionalCredentials:{second:{...second,uid:'wrong'}}},owner));
 assert.throws(()=>credentialsForIdentity({...primary,additionalCredentials:{duplicate:primary}},owner));
 const record=registrationChallenge({signer:owner,batchId:'fixture',version:1,manifestHash:'a'.repeat(64),now});
 const options=await signingOptions(record,list);
 assert.equal(options.userVerification,'required');
 assert.deepEqual(options.allowCredentials.map(c=>c.id),[primary.id,second.id]);
 assert.ok(options.allowCredentials.every(c=>!c.transports?.length));
 const register=await registrationOptions(record,list);
 assert.equal(register.authenticatorSelection.userVerification,'required');
 assert.deepEqual(register.excludeCredentials.map(c=>c.id),[primary.id,second.id]);
});
test('new device enrollment only synthetic founder, recent verified Google login, bounded credentials',()=>{
 assert.equal(mayEnrollAdditionalDevice(enrollment),true);
 for(const change of [{synthetic:false},{memberIsPilot:false},{email:'other'},{authTime:now/1000-301},{credentialCount:5},{credentialCount:0}])
  assert.equal(mayEnrollAdditionalDevice({...enrollment,...change}),false);
 const service=readFileSync('lib/server/receipt-pilot/service.ts','utf8');
 assert.match(service,/record.additionalDevice===true&&additionalDeviceAllowed/);
 assert.match(service,/credentialIds:registered.map/);
 assert.match(service,/verifySigning\(\{record,credential:selected/);
 assert.match(service,/credentialId:selected.id,credentialPublicKey:selected.publicKey/);
});
test('canonical signer HTML is dynamic and private no-store at Next and Hosting; static assets unchanged',()=>{
 const layout=readFileSync('app/assinar-recebimentos/layout.tsx','utf8');
 const cfg=readFileSync('next.config.ts','utf8');
 const hosting=JSON.parse(readFileSync('ops/cloud-run-hosting/firebase.json','utf8')).hosting;
 assert.match(layout,/dynamic = 'force-dynamic'/);
 assert.match(layout,/revalidate = 0/);
 assert.match(cfg,/source: '\/assinar-recebimentos',[\s\S]*?Cache-Control',[^\n]*?no-store/);
 assert.match(hosting.headers.find(x=>x.source==='/assinar-recebimentos').headers.find(h=>h.key==='Cache-Control').value,/no-store/);
 assert.ok(!hosting.headers.some(x=>/_next/.test(x.source)));
 assert.deepEqual(hosting.rewrites,[{source:'**',run:{serviceId:'emprovex-cloudrun-candidate',region:'southamerica-east1'}}]);
});
