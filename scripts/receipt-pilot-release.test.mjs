import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {generateKeyPair,SignJWT} from 'jose';
import {allowPilotBatch,receiptGmailFrom} from '../lib/server/receipt-pilot/domain.mjs';
import {verifyReceiptDeploymentToken,PREFLIGHT_DEPLOYER,PREFLIGHT_AUDIENCE} from '../lib/server/receipt-pilot/preflight-auth.mjs';

test('founder-only release does not permit official batches; future institutional flag remains explicit',()=>{
 assert.equal(allowPilotBatch(true,{designated:false}),true);
 assert.equal(allowPilotBatch(false,{designated:false}),false);
 assert.equal(allowPilotBatch('true',{designated:false}),false);
 assert.equal(allowPilotBatch(false,{designated:true}),true);
 const service=readFileSync('lib/server/receipt-pilot/service.ts','utf8');
 assert.match(service,/requireFiscal\(allowPilotBatch\(synthetic,readPilotPolicy\(\)\),403/);
 const view=readFileSync('features/receipt-pilot/ReceiptAdmin.tsx','utf8');
 assert.match(view,/disabled=\{busy\|\|!adminLoaded\|\|!designatedEnabled\|\|!commission\|\|!selected\.length\|\|!selectedValid\|\|\(signatureFlow==='google-link'&&!officialEmailsReady\)\}/);
});

test('Gmail sender from the approved founder grant is restricted to synthetic lots',()=>{
 const policy={emails:['fixture@gmail.com','alias@gmail.com'],designated:false},institutional='owner@example.invalid';
 const args={synthetic:true,policy,configured:'Fixture@gmail.com',institutional};
 assert.equal(receiptGmailFrom(args),'fixture@gmail.com');
 assert.throws(()=>receiptGmailFrom({...args,synthetic:false}));
 assert.throws(()=>receiptGmailFrom({...args,configured:'unrelated@gmail.com'}));
 assert.equal(receiptGmailFrom({...args,configured:institutional,synthetic:false}),institutional);
});

test('read-only deployment preflight requires actual Google-signed token, exact audience and verified deployment identity',async()=>{
 const {publicKey,privateKey}=await generateKeyPair('RS256');
 const wrong=await generateKeyPair('RS256');
 async function token({email=PREFLIGHT_DEPLOYER,verified=true,aud=PREFLIGHT_AUDIENCE,iss='https://accounts.google.com',iat=Math.floor(Date.now()/1000),signer=privateKey}={}){
  return 'Bearer '+await new SignJWT({email,email_verified:verified}).setProtectedHeader({alg:'RS256'}).setSubject('test-service-account').setIssuer(iss).setAudience(aud).setIssuedAt(iat).setExpirationTime(iat+300).sign(signer);
 }
 await verifyReceiptDeploymentToken(await token(),publicKey);
 await assert.rejects(verifyReceiptDeploymentToken(null,publicKey));
 await assert.rejects(verifyReceiptDeploymentToken(await token({email:'other@example.invalid'}),publicKey));
 await assert.rejects(verifyReceiptDeploymentToken(await token({verified:false}),publicKey));
 await assert.rejects(verifyReceiptDeploymentToken(await token({aud:'https://evil.example'}),publicKey));
 await assert.rejects(verifyReceiptDeploymentToken(await token({iss:'https://evil.example'}),publicKey));
 await assert.rejects(verifyReceiptDeploymentToken(await token({iat:Math.floor(Date.now()/1000)-3600}),publicKey));
 await assert.rejects(verifyReceiptDeploymentToken(await token({signer:wrong.privateKey}),publicKey));
 const route=readFileSync('app/api/ops/receipt-pilot-preflight/route.ts','utf8');
 assert.ok(route.indexOf('await verifyReceiptDeploymentToken')<route.indexOf('await receiptPilotPreflight'));
 assert.match(route,/status:401/);
 assert.doesNotMatch(route,/console\.|req\.json\(|req\.url/);
});

test('Cloud Run maps only six dedicated versioned secrets, never reads payloads, stage and promotion preflight are mandatory',()=>{
 const activation=JSON.parse(readFileSync('ops/cloud-run/receipt-pilot.json','utf8'));
 assert.equal(activation.mode,'founder-institutional');
 assert.equal(activation.enabled,true);
 const stage=readFileSync('.github/workflows/emprovex-cloud-run-stage.yml','utf8');
 const promote=readFileSync('.github/workflows/emprovex-cloud-run-promote.yml','utf8');
 assert.equal((stage.match(/"EMPROVEX_RECEIPT_[A-Z_]+=emprovex-receipt-[a-z-]+:1"/g)||[]).length,6);
 assert.match(stage,/--update-secrets=/);
 assert.doesNotMatch(stage,/secrets versions access/);
 assert.match(stage,/EMPROVEX_RECEIPT_PILOT_DESIGNATED_ENABLED=\$receipt_designated/);
 assert.match(stage,/receipt_designated=1/);
 assert.equal(allowPilotBatch(true,{designated:true}),false);
 assert.match(stage,/EMPROVEX_RECEIPT_PILOT_WHATSAPP_ENABLED=0/);
 assert.match(stage,/--no-traffic/);
 assert.match(stage,/receipt-ready\.json/);
 assert.ok(promote.indexOf('Require receipt candidate readiness before any traffic mutation')<promote.indexOf('Promote traffic, verify live health'));
 assert.ok(promote.indexOf('receipt-live.json')<promote.indexOf('finished=1'));
});
