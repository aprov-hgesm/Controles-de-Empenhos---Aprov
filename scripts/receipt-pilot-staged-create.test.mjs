import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runReceiptPreparation} from '../features/receipt-pilot/preparationClient.mjs';
import {mayCancelUnissuedReceipt} from '../lib/server/receipt-pilot/dispatch.mjs';
const id='00000000-0000-4000-8000-000000000001';
for(const total of [1,12,32,50])test('prepares '+total+' NFs in bounded requests, only commits once',async()=>{
 let count=0,commits=0;const events=[];
 const result=await runReceiptPreparation({operationId:id,input:{invoiceIds:Array.from({length:total},(_,i)=>'nf-'+i),commissionId:'dec'},progress:e=>events.push(e),request:async body=>{
  assert.equal(body.operationId,id);
  if(body.action==='create-next')count++;
  if(body.action==='create-finish'){assert.equal(count,total);commits++;}
  return {id,processed:count,total,state:commits?'complete':'preparing'};
 }});
 assert.equal(result.processed,total);assert.equal(commits,1);assert(events.some(x=>x.includes('documento '+total+' de '+total)));
});
test('lost response after completion resumes without creating another remessa',async()=>{
 let total=12,count=0,commits=0,fail=true;
 const request=async body=>{
  if(body.action==='create-next'){count++;if(count===6&&fail){fail=false;throw new Error('504');}}
  if(body.action==='create-finish'){commits++;throw new Error('504');}
  return {id,total,processed:count,state:commits?'complete':'preparing'};
 };
 const context={operationId:id,input:{invoiceIds:Array.from({length:total},(_,i)=>'nf-'+i)},request};
 await assert.rejects(runReceiptPreparation(context),/504/);
 await assert.rejects(runReceiptPreparation(context),/504/);
 assert.equal((await runReceiptPreparation(context)).processed,total);assert.equal(commits,1);
});
test('non-advancing or invalid server progress never issues a commit',async()=>{
 const actions=[];
 await assert.rejects(runReceiptPreparation({operationId:id,input:{},request:async b=>{actions.push(b.action);return {id,total:12,processed:0,state:'preparing'};}}),/não confirmada/);
 assert.deepEqual(actions,['create-plan','create-next']);
});
test('only an unissued real remessa is cancellable',()=>{
 const b={synthetic:false,memberStates:{}};
 assert(mayCancelUnissuedReceipt(b));
 for(const invalid of [{synthetic:true},{supersededBy:'previous'},{firstInvitedAt:1},{memberStates:{a:{inviteHash:'hash'}}},{memberStates:{a:{inviteEmail:'x@example.test'}}},{memberStates:{a:{time:1}}},{memberStates:{a:{signatureHash:'hash'}}}])assert.equal(mayCancelUnissuedReceipt({...b,...invalid}),false);
});
test('server finalizes only verified state in one atomic transaction and releases locks without changing NF locations',()=>{
 const source=readFileSync('lib/server/receipt-pilot/service.ts','utf8');
 const finish=source.slice(source.indexOf('async function finishPreparedReceipt'),source.indexOf('// A remessa can issue'));
 assert.match(finish,/p.records.length===p.documents.length/);assert.match(finish,/v\?\.updateTime\?\?null/);assert.match(finish,/locks.every/);
 assert.match(finish,/tx.put\(batchPath,batch\);tx.delete\(path\)/);
 assert.doesNotMatch(finish,/localizacaoAtual/);
 const cancel=source.slice(source.indexOf('async function cancelUnissuedReceipt'),source.indexOf('// Explicit cleanup of at most'));
 assert.match(cancel,/mayCancelUnissuedReceipt/);assert.match(cancel,/for\(const lock of locks\)tx.delete\(lock\)/);
 assert.doesNotMatch(cancel,/localizacaoAtual|drive\.write|drive\.trash|tx\.put\(assigned/);
});

test('cleanup is only for cancelled unissued private copies and is bounded',()=>{
 const source=readFileSync('lib/server/receipt-pilot/service.ts','utf8');
 const cleanup=source.slice(source.indexOf('async function cleanupCancelledReceipt'),source.indexOf('// Explicit founder action'));
 assert.match(cleanup,/supersededBy==='remessa-cancelada-sem-envio'&&!receiptLinksIssued/);
 assert.match(cleanup,/slice\(0,2\)/);
 assert.match(cleanup,/refs.original,refs.term,refs.current/);
 assert.match(cleanup,/refs\?\.original\?\.sha256===d.originalPdfHash/);
 assert.match(cleanup,/drive.trash/);
 assert.doesNotMatch(cleanup,/invoicePdfDownload|fiscalStorage|tx.delete\(lock/);
 const drive=readFileSync('lib/server/receipt-pilot/drive.ts','utf8');
 assert.match(drive,/body:JSON.stringify\(\{trashed:true\}\)/);
 assert.match(drive,/latest.trashed===true/);
 assert.match(drive,/m.appProperties\?\.receiptKey===ref.key/);
});
