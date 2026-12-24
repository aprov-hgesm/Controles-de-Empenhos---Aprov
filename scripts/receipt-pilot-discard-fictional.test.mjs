import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {discardFictionalRecord,isDiscardableFictional,DISCARDED_FICTIONAL} from '../lib/server/receipt-pilot/discardFictional.mjs';
import {PILOT_MEMBER_ID} from '../lib/server/receipt-pilot/domain.mjs';
import {groupRemittances} from '../features/receipt-pilot/receiptRemittanceGroups.mjs';
const fixture=()=>({synthetic:true,commissionId:null,manifest:{realInvoiceTest:false,documents:[{invoiceId:'fixture-id',snapshot:{nf:'TESTE-001',ne:'TESTE-NE'}}],members:[{memberId:PILOT_MEMBER_ID}]},memberStates:{[PILOT_MEMBER_ID]:{time:1,inviteHash:'hash',signatureHash:'sig',archiveHash:'archive'}},fileRefs:{term:{sha256:'pdf'}}});
test('fictional-only discard preserves evidence and revokes the invite',()=>{
 const original=fixture(),next=discardFictionalRecord(original,'founder',42);
 assert.ok(next);assert.equal(next.supersededBy,DISCARDED_FICTIONAL);assert.equal(next.discardedAt,42);
 assert.equal(next.memberStates[PILOT_MEMBER_ID].revokedAt,42);
 assert.equal(next.memberStates[PILOT_MEMBER_ID].signatureHash,'sig');
 assert.equal(next.memberStates[PILOT_MEMBER_ID].archiveHash,'archive');
 assert.equal(next.manifest,original.manifest);assert.equal(next.fileRefs,original.fileRefs);
 assert.equal(original.memberStates[PILOT_MEMBER_ID].revokedAt,undefined);
 const publicBatch={id:'fixture',createdAt:1,synthetic:true,realInvoiceTest:false,supersededBy:next.supersededBy,documents:next.manifest.documents,members:[]};
 const g=groupRemittances([publicBatch]);assert.equal(g.active.length,0);assert.equal(g.history.length,0);assert.equal(g.fictional.length,0);
});
test('reject real NF tests, official, tampered fixture, superseded, and designated commission',()=>{
 for(const b of [{...fixture(),synthetic:false},{...fixture(),commissionId:'actual'},
   {...fixture(),supersededBy:'old'},{...fixture(),manifest:{...fixture().manifest,realInvoiceTest:true}},
   {...fixture(),manifest:{...fixture().manifest,documents:[{snapshot:{nf:'TESTE-001',ne:'TESTE-NE',sourceFingerprint:'actual'}}]}},
   {...fixture(),manifest:{...fixture().manifest,documents:[{snapshot:{nf:'68794',ne:'2026NE39'}}]}}]){
  assert.equal(isDiscardableFictional(b),false);assert.equal(discardFictionalRecord(b,'founder',42),null);
 }
});
test('existing revocation is preserved; route is founder authenticated and can write only the fixture metadata',()=>{
 const o=fixture();o.memberStates[PILOT_MEMBER_ID].revokedAt=12;
 assert.equal(discardFictionalRecord(o,'founder',42).memberStates[PILOT_MEMBER_ID].revokedAt,12);
 const service=readFileSync('lib/server/receipt-pilot/service.ts','utf8');
 const fn=service.slice(service.indexOf('async function discardFictionalTest'),service.indexOf('async function activeInvoiceReceipt'));
 assert.match(fn,/await admin\(req\)/);assert.match(fn,/db.transaction/);assert.match(fn,/locks.every\(l=>!l\)/);
 assert.match(fn,/tx.put\(path,next\)/);assert.doesNotMatch(fn,/tx.delete|db.path\('invoices'|receiptDrive\(/);
 assert.match(service,/case 'discard-fictional-test':return discardFictionalTest/);
 const ui=readFileSync('features/receipt-pilot/ReceiptAdmin.tsx','utf8');
 assert.match(ui,/b.synthetic&&!b.realInvoiceTest&&!b.supersededBy&&<button/);
 assert.match(ui,/window.confirm\('Excluir este teste fictício/);
 assert.match(ui,/action:'discard-fictional-test'/);
});
