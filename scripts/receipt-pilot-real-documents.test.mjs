import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {receiptLinksIssued,planReceiptDispatch} from '../lib/server/receipt-pilot/dispatch.mjs';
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
 const prepare=source.slice(source.indexOf('export async function createBatch'),source.indexOf('export async function issueInvite'));
 const invite=source.slice(source.indexOf('export async function issueInvite'),source.indexOf('export async function signGoogle'));
 assert.doesNotMatch(prepare,/localizacaoAtual:'COMISSAO'|comissaoDate:new Date/);
 const dispatch=source.slice(source.indexOf('async function receiptDispatchPaths'),source.indexOf('async function finishPreparedReceipt'));
 assert.match(invite,/receiptDispatchPaths\(db,tx,b,alreadyIssued,issuedAt\)/);
 assert.match(dispatch,/if\(!alreadyIssued&&\(!b.synthetic\|\|b.manifest.realInvoiceTest\)\)/);
 assert.match(dispatch,/if\(dispatch==='move'\)sendPaths.set/);
 assert.match(invite,/for\(const \[invoicePath,invoice\] of sendPaths\)tx.put/);
 assert.match(invite,/firstInvitedAt:issuedAt/);
 assert.match(dispatch,/receiptSourceFingerprint\(invoice,ne\)===docs\[i\].snapshot.sourceFingerprint/);
 assert.match(invite,/await db.transaction/);
 assert.match(source,/linksIssued:receiptLinksIssued\(b\)/);
 assert.match(source,/for\(const lock of locks\)tx.delete\(lock\)/);
 assert.match(source,/supersededBy:'homologacao-encerrada'/);
 assert.match(source,/b.synthetic===true&&b.manifest.realInvoiceTest===true/);
 assert.match(readFileSync('lib/server/receipt-pilot/pdf.ts','utf8'),/HOMOLOGACAO - SEM EFEITO OFICIAL/);
});

test('links are the dispatch trigger; prior status and historic invites remain intact',()=>{
 const prepared={memberStates:{}};
 assert.equal(receiptLinksIssued(prepared),false);
 assert.equal(receiptLinksIssued({firstInvitedAt:42,memberStates:{}}),true);
 assert.equal(receiptLinksIssued({memberStates:{m:{inviteHash:'hash',revokedAt:44}}}),true);
 assert.equal(receiptLinksIssued({memberStates:{m:{time:40}}}),true);
 const test={synthetic:true,realInvoiceTest:true,alreadyIssued:false};
 assert.equal(planReceiptDispatch({...test,location:'APROVISIONAMENTO'}),'overlay');
 assert.equal(planReceiptDispatch({...test,location:'COMISSAO'}),'invalid');
 assert.equal(planReceiptDispatch({...test,realInvoiceTest:false,location:'APROVISIONAMENTO'}),'none');
 const real={synthetic:false,realInvoiceTest:false,alreadyIssued:false};
 assert.equal(planReceiptDispatch({...real,location:'APROVISIONAMENTO'}),'move');
 assert.equal(planReceiptDispatch({...real,location:'COMISSAO'}),'preserve');
 assert.equal(planReceiptDispatch({...real,location:'ORDENADOR_DESPESAS'}),'invalid');
 assert.equal(planReceiptDispatch({...real,location:'TESOURARIA'}),'invalid');
 for(const location of ['APROVISIONAMENTO','COMISSAO','ORDENADOR_DESPESAS','TESOURARIA'])
  assert.equal(planReceiptDispatch({...real,alreadyIssued:true,location}),'none');
 const ui=readFileSync('features/notas-fiscais/components/NotasFiscaisView.tsx','utf8');
 assert.match(ui,/receipt\?\.synthetic && receipt.linksIssued/);
 assert.match(ui,/testRemessa && storedLocation==='APROVISIONAMENTO' \? 'COMISSAO'/);
});
