import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {groupRemittances} from '../features/receipt-pilot/receiptRemittanceGroups.mjs';
import {receiptMetrics} from '../features/receipt-pilot/receiptMetrics.mjs';
const members=[{time:1,govStatus:'archived'}];
const testBatch=(id,extra={})=>({id,createdAt:1,synthetic:true,realInvoiceTest:true,documents:[{invoiceId:id}],members,...extra});
test('closed test does not reserve invoice and no fictional batch pollutes active queue',()=>{
 const closed=testBatch('closed',{supersededBy:'homologacao-encerrada',cancelledAt:4,members:[{...members[0],revokedAt:4}]});
 const real=testBatch('real'), fictional=testBatch('fictional',{realInvoiceTest:false});
 const g=groupRemittances([closed,real,fictional]);
 assert.deepEqual(g.active.map(b=>b.id),['real']);
 assert.deepEqual(g.history.map(b=>b.id),['closed']);
 assert.deepEqual(g.fictional.map(b=>b.id),['fictional']);
 assert.deepEqual([...g.testInvoiceIds],['real']);
 assert.deepEqual([...receiptMetrics([closed,real,fictional]).reserved],['real']);
});
test('completed test remains active until explicitly closed; revoked and pending are active but not complete',()=>{
 const complete=testBatch('complete'),revoked=testBatch('revoked',{members:[{...members[0],revokedAt:8}]}),pending=testBatch('pending',{members:[{}]}),official=testBatch('official',{synthetic:false,realInvoiceTest:false});
 const group=groupRemittances([revoked,complete,pending,official]);
 assert.deepEqual(group.active.map(b=>b.id),['revoked','complete','pending','official']);
 assert.deepEqual(group.complete.map(b=>b.id),['complete','official']);
 assert.equal(group.testInvoiceIds.size,3);
});
test('history collapses details, excludes mutation controls, and defaults to active remessas',()=>{
 const ui=readFileSync('features/receipt-pilot/ReceiptAdmin.tsx','utf8');
 assert.match(ui,/useState<'active'\|'complete'\|'history'\|'fictional'>\('active'\)/);
 assert.match(ui,/!b.supersededBy\|\|expandedHistory\[b.id\]/);
 assert.match(ui,/!b.supersededBy&&b.members.some\(m=>m.time\)&&b.pdfStatus/);
 assert.match(ui,/setFilter\('active'\);await refresh/);
 assert.match(ui,/testInvoiceIds.size/);
 assert.match(ui,/action:'cancel-real-test'/);
});
