import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { isoCBOR } from '@simplewebauthn/server/helpers';
import { sealManifest, PILOT_MEMBER_ID } from '../lib/server/receipt-pilot/domain.mjs';
import { RP_ID, RP_ORIGIN, assertRequestOrigin, normalizeDrawing, normalizeDecisions, registrationChallenge,registrationOptions,verifyRegistration,signingChallenge,signingOptions,verifySigning } from '../lib/server/receipt-pilot/passkey.mjs';

const signer={uid:'synthetic-user',email:'fixture@example.invalid',memberId:PILOT_MEMBER_ID};
const {manifest,manifestHash}=sealManifest({batchId:'fixture',version:1,documents:[
 {invoiceId:'fake-nf',termId:'fake-term',originalPdf:Buffer.from('fixture original'),termPdf:Buffer.from('fixture term'),snapshot:{nf:'fixture'}}
]});
const context={signer,batchId:'fixture',version:1,manifestHash,now:1700000000000};
const drawing=[[[0,200],[100,400],[200,150],[300,500],[400,900],[500,600]]];
const decisions=[{termId:'fake-term',result:'reservation',note:'Synthetic test only'}];
const keypair=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
const jwk=keypair.publicKey.export({format:'jwk'});
const publicKey=isoCBOR.encode(new Map([[1,2],[3,-7],[-1,1],[-2,Buffer.from(jwk.x,'base64url')],[-3,Buffer.from(jwk.y,'base64url')]]));
const credentialId=randomBytes(32);
const id=credentialId.toString('base64url');
const credential={uid:signer.uid,email:signer.email,id,publicKey:Buffer.from(publicKey).toString('base64url'),counter:0,transports:['internal']};
const sha=value=>createHash('sha256').update(value).digest();
const clientData=(type,challenge,origin=RP_ORIGIN)=>Buffer.from(JSON.stringify({type,challenge,origin,crossOrigin:false}));
function authResponse(challenge,opts={}){
 const client=clientData('webauthn.get',challenge,opts.origin);
 const data=Buffer.alloc(37);sha(opts.rpId||RP_ID).copy(data);data[32]=opts.flags??5;data.writeUInt32BE(opts.counter??1,33);
 return {id,rawId:id,type:'public-key',clientExtensionResults:{},response:{clientDataJSON:client.toString('base64url'),authenticatorData:data.toString('base64url'),
  signature:sign('sha256',Buffer.concat([data,sha(client)]),keypair.privateKey).toString('base64url')}};
}
function regResponse(challenge,flags=0x45){
 const client=clientData('webauthn.create',challenge);
 const data=Buffer.alloc(55);sha(RP_ID).copy(data);data[32]=flags;data.writeUInt16BE(credentialId.length,53);
 const obj=isoCBOR.encode(new Map([['fmt','none'],['attStmt',new Map()],['authData',Buffer.concat([data,credentialId,Buffer.from(publicKey)])]]));
 return {id,rawId:id,type:'public-key',clientExtensionResults:{},response:{clientDataJSON:client.toString('base64url'),attestationObject:Buffer.from(obj).toString('base64url'),transports:['internal']}};
}

test('real library registration requires device-user verification and official RP/origin',async()=>{
 const record=registrationChallenge(context);
 const options=await registrationOptions(record);
 assert.equal(options.challenge,record.challenge);
 assert.equal(options.rp.id,RP_ID);
 assert.equal(options.authenticatorSelection.userVerification,'required');
 const verified=await verifyRegistration({...context,record,response:regResponse(record.challenge)});
 assert.equal(verified.id,id);assert.equal(verified.publicKey,credential.publicKey);
 await assert.rejects(verifyRegistration({...context,record,response:regResponse(record.challenge,0x41)}));
 await assert.rejects(verifyRegistration({...context,record,response:regResponse(record.challenge),now:record.expiresAt}));
 assert.throws(()=>assertRequestOrigin('https://evil.example'));
});

test('real library verifies signed authentication assertion and rejects every altered binding',async()=>{
 const record=signingChallenge({...context,manifest,drawing,decisions,declarationAccepted:true});
 const options=await signingOptions(record,credential);
 assert.equal(options.challenge,record.challenge);
 assert.equal(options.userVerification,'required');
 const response=authResponse(record.challenge);
 const args={...context,manifest,record,credential,response};
 assert.equal((await verifySigning(args)).newCounter,1);
 await assert.rejects(verifySigning({...args,response:authResponse('wrong-challenge')}));
 await assert.rejects(verifySigning({...args,response:authResponse(record.challenge,{origin:'https://evil.example'})}));
 await assert.rejects(verifySigning({...args,response:authResponse(record.challenge,{rpId:'evil.example'})}));
 await assert.rejects(verifySigning({...args,response:authResponse(record.challenge,{flags:1})}));
 await assert.rejects(verifySigning({...args,credential:{...credential,counter:1}}));
 await assert.rejects(verifySigning({...args,credential:{...credential,uid:'another-user'}}));
 await assert.rejects(verifySigning({...args,record:{...record,consumedAt:context.now}}));
 await assert.rejects(verifySigning({...args,record:{...record,drawingHash:'a'.repeat(64)}}));
 await assert.rejects(verifySigning({...args,record:{...record,decisionsHash:'a'.repeat(64)}}));
 await assert.rejects(verifySigning({...args,manifest:{...manifest,version:2}}));
});
test('drawings and dispositions are bounded and no client-supplied image or unsigned disposition is accepted',()=>{
 assert.throws(()=>normalizeDrawing('data:image/png;base64,abc'));
 assert.throws(()=>normalizeDrawing([[[1,1],[2,2]]]));
 assert.throws(()=>normalizeDrawing([[[0,0],[1001,2]]]));
 assert.equal(normalizeDrawing(drawing).drawingHash.length,64);
 assert.throws(()=>normalizeDecisions([{termId:'fake-term',result:'returned',note:''}],manifest));
 assert.throws(()=>normalizeDecisions([{termId:'fake-term',result:'confirmed',note:'divergent'}],manifest));
 assert.throws(()=>signingChallenge({...context,manifest,drawing,decisions,declarationAccepted:false}));
});
