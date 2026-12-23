import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sealManifest,sealMembers,termSignatureKey,declarationKey,createSigningChallenge,assertChallengeBinding,requirePilotSigner} from '../lib/server/receipt-pilot/domain.mjs';
import {normalizeDecisions} from '../lib/server/receipt-pilot/passkey.mjs';
const makeMembers=m=>Array.from({length:m},(_,i)=>({memberId:'member-'+i,name:'Fixture '+i,role:'Fixture',email:'fixture'+i+'@example.invalid'}));
test('N documents × M individual records, unique confirmation per member, all dimensions dynamic',()=>{
 for(const n of [1,5,11,17,20,50,125])for(const m of [1,2,4,7]){
  const members=makeMembers(m);
  const documents=Array.from({length:n},(_,i)=>({termId:'term-'+i,invoiceId:'nf-'+i,snapshot:{nf:String(i)},originalPdf:Buffer.from('source '+i),termPdf:Buffer.from('term '+i)}));
  const {manifest,manifestHash}=sealManifest({batchId:'fixture',version:1,documents,members});
  assert.equal(manifest.documents.length,n);assert.equal(manifest.members.length,m);
  const keys=members.flatMap(member=>manifest.documents.map(d=>termSignatureKey({batchId:'fixture',version:1,memberId:member.memberId,termId:d.termId})));
  assert.equal(new Set(keys).size,n*m);
  assert.equal(new Set(members.map(member=>declarationKey({batchId:'fixture',version:1,memberId:member.memberId}))).size,m);
  const decisions=manifest.documents.map(d=>({termId:d.termId,result:'confirmed',note:''}));
  assert.equal(normalizeDecisions(decisions,manifest).decisions.length,n);
  const signer={uid:'fixture-uid',email:members[0].email,memberId:members[0].memberId};
  const context={signer,batchId:'fixture',version:1,manifestHash,now:1000};
  const record=createSigningChallenge({...context,declarationAccepted:true});
  assert.doesNotThrow(()=>assertChallengeBinding({...context,record}));
  assert.throws(()=>assertChallengeBinding({...context,record,signer:{...signer,memberId:'other-member'}}));
 }
});
test('no designated-member invitation until independently enabled, and another email cannot use it',()=>{
 const invitation={memberId:'member-0',email:'fixture0@example.invalid'};
 const ident={uid:'fixture-uid',email:invitation.email,signInProvider:'google.com'};
 assert.throws(()=>requirePilotSigner(ident,{emails:[],designated:false},invitation));
 assert.equal(requirePilotSigner(ident,{emails:[],designated:true},invitation).memberId,invitation.memberId);
 assert.throws(()=>requirePilotSigner({...ident,email:'other@example.invalid'},{emails:[],designated:true},invitation));
 assert.throws(()=>sealMembers([invitation,invitation]));
 const context={batchId:'fixture',version:1,memberId:'member-0',termId:'term-0'};
 assert.notEqual(termSignatureKey(context),termSignatureKey({...context,memberId:'member-1'}));
 assert.notEqual(declarationKey(context),declarationKey({...context,version:2}));
});

test('WhatsApp message lists each dynamic member with personal link and simple steps',async()=>{
 const {receiptInviteMessage}=await import('../features/receipt-pilot/receiptInviteMessage.mjs');
 for(const n of [1,4,7]){
  const rows=Array.from({length:n},(_,i)=>({name:'Nome '+i,role:'Membro '+i,url:'https://example.invalid/#link-'+i}));
  const result=receiptInviteMessage(rows,{synthetic:true});
  assert.match(result,/sem efeito oficial/);
  for(const row of rows)assert.ok(result.includes(row.name+' — '+row.role+'\n'+row.url));
  assert.equal((result.match(/https:\/\//g)||[]).length,n);
  for(const step of [/conta Google pessoal/,/uma única vez/,/Gov\.br/,/Volte ao mesmo link/,/PDF assinado/,/Concluir e sair/])assert.match(result,step);
 }
 assert.equal(receiptInviteMessage([]),'');
});
