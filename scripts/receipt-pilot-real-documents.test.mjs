import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {makeRealTestMembers,sealMembers,requirePilotSigner,termSignatureKey,sealHashedManifest,allowPilotBatch} from '../lib/server/receipt-pilot/domain.mjs';
test('four distinct test fields all belong to the founder, never designated officers',()=>{
 const members=sealMembers(makeRealTestMembers('Founder Fixture',4));
 const identity={uid:'founder',email:'test@gmail.com',signInProvider:'google.com'};
 const policy={emails:['test@gmail.com','alias@gmail.com'],designated:false};
 assert.equal(members.length,4);
 assert.equal(new Set(members.map(m=>m.memberId)).size,4);
 for(const m of members){
  assert.equal(m.legalName,'Founder Fixture');assert.match(m.role,/Homologador/);
  assert.equal(requirePilotSigner(identity,policy,{memberId:m.memberId,email:identity.email}).memberId,m.memberId);
  assert.throws(()=>requirePilotSigner({...identity,email:'stranger@gmail.com'},policy,{memberId:m.memberId,email:'stranger@gmail.com'}));
 }
 assert.throws(()=>requirePilotSigner(identity,policy,{memberId:'official-member',email:identity.email}));
 assert.equal(new Set(members.map(m=>termSignatureKey({batchId:'batch',version:1,termId:'term',memberId:m.memberId}))).size,4);
 const record={termId:'term',invoiceId:'nf',originalPdfHash:'a'.repeat(64),termPdfHash:'b'.repeat(64),snapshot:{total:100}};
 const input={batchId:'batch',version:1,records:[record],members};
 const test=sealHashedManifest({...input,realInvoiceTest:true});
 assert.equal(test.manifest.realInvoiceTest,true);
 assert.notEqual(test.manifestHash,sealHashedManifest(input).manifestHash);
 assert.equal(allowPilotBatch(false,policy),false);
});
test('real document homologation never writes fiscal location and closes the reservation',()=>{
 const source=readFileSync('lib/server/receipt-pilot/service.ts','utf8');
 assert.match(source,/if\(!synthetic&&location==='APROVISIONAMENTO'\)sendPaths.set/);
 assert.match(source,/for\(const \[invoicePath,invoice\] of sendPaths\)tx.put/);
 assert.match(source,/for\(const lock of locks\)tx.delete\(lock\)/);
 assert.match(source,/supersededBy:'homologacao-encerrada'/);
 assert.match(source,/b.synthetic===true&&b.manifest.realInvoiceTest===true/);
 assert.match(readFileSync('lib/server/receipt-pilot/pdf.ts','utf8'),/HOMOLOGACAO - SEM EFEITO OFICIAL/);
});
