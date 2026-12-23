import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const page=readFileSync('app/assinar-recebimentos/page.tsx','utf8');
const client=readFileSync('features/receipt-pilot/client.ts','utf8');
test('signer has a bounded, cancellable passkey ceremony and renews exhausted browser activation',()=>{
 assert.match(page,/navigator\.userActivation[\s\S]*?setPrepared\(next\)/);
 assert.match(page,/if\(existing&&!enrollDevice\)\{await confirmPasskey\(existing,user\);return;\}/);
 assert.match(page,/Promise\.race\(\[data\.kind==='register'\?startRegistration/);
 assert.match(page,/WebAuthnAbortService\.cancelCeremony\(\);reject/);
 assert.match(page,/},60000\)/);
 assert.match(page,/data-testid="receipt-operation"/);
 assert.match(page,/motion-reduce:animate-none/);
 assert.match(page,/Confirmar Passkey agora/);
});
test('fresh Google identity required for enrollment; do not trust prior Passkey as evidence of new enrollment',()=>{
 assert.match(page,/reauthenticateWithPopup\(user,provider\)/);
 assert.match(page,/actor\.uid!==user\.uid/);
 assert.match(page,/enrollDevice:true/);
 assert.match(page,/latest\.passkeyCount>data\.previousPasskeyCount/);
 assert.match(page,/view\.passkeyCount\|\|0\)>=5/);
 assert.match(page,/const latest=await refreshMember\(\)\.catch/);
 assert.match(page,/if\(!latest\)\{setCommitUncertain\(true\)/);
});
test('explicit clickable documents, signed declaration upload and anonymous verifier use versioned links',()=>{
 assert.match(page,/cursor-pointer transition duration-150/);
 assert.match(page,/active:scale-\[\.98\]/);
 assert.match(page,/\?ui=20261223v07#verify=/);
 assert.match(page,/verifyPublicReceipt\(code\)/);
 assert.match(client,/JSON.stringify\(\{action:'verify-public',code\}\)/);
 assert.match(page,/aria-label="Enviar declaração assinada"/);
 assert.match(page,/action:'declaration-upload',token,base64:await readUpload\(file\)/);
 assert.match(client,/requestPilot\(user,body,true,false,60000\)/);
});
