import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {generateDeclaration,pdfHash} from '../lib/server/receipt-pilot/pdf.ts';
import {PDFDocument} from 'pdf-lib';
import {planReceiptAuxiliary} from '../features/receipt-pilot/declarationFlow.mjs';

const fixture={batchId:'fixture',version:1,id:'b'.repeat(64),member:{memberId:'fixture',name:'Homologador',role:'Campo de teste'},time:1798110000000,manifestHash:'a'.repeat(64),rows:Array.from({length:50},(_,i)=>({termId:'term'+i,nf:'NF'+i,ne:'NE'+i,supplier:'Fornecedor teste',termHash:'a'.repeat(64),key:'c'.repeat(64),outcome:{termId:'term'+i,result:'confirmed',note:''}}))};

test('declaration retry has exactly identical PDF bytes for immutable inputs and does not read Firestore to render',async()=>{
 const first=generateDeclaration(fixture),second=generateDeclaration(fixture);
 assert.equal(pdfHash(first),pdfHash(second));
 assert.deepEqual(first,second);
 assert.equal(Buffer.from(first.subarray(0,5)).toString(),'%PDF-');
 const doc=await PDFDocument.load(first);
 assert.ok(doc.getPageCount()>1);
 assert.notEqual(pdfHash(first),pdfHash(generateDeclaration({...fixture,rows:fixture.rows.slice(0,20)})));
});
test('intermediate signer sends receipt independently; materialize full remessa only after all signatures',()=>{
 const partial={signature:{pdfStatus:'pending',receiptStatus:'pending'},members:[{time:1},{time:2},{},{}]};
 assert.deepEqual(planReceiptAuxiliary(partial),{sendReceipt:true,materializeFinal:false});
 const final={...partial,members:[{time:1},{time:2},{time:3},{time:4}]};
 assert.deepEqual(planReceiptAuxiliary(final),{sendReceipt:true,materializeFinal:true});
 assert.deepEqual(planReceiptAuxiliary({...final,members:[{time:1},{time:2,revokedAt:3}]}),{sendReceipt:true,materializeFinal:false});
 assert.deepEqual(planReceiptAuxiliary({...final,signature:{pdfStatus:'ready',receiptStatus:'sent'}}),{sendReceipt:false,materializeFinal:false});
 assert.deepEqual(planReceiptAuxiliary(null),{sendReceipt:false,materializeFinal:false});
});
test('download generates and reads only issued declaration, bypassing bulk PDFs and email; preserves binding, immutable archived files and post-write checks',()=>{
 const service=readFileSync('lib/server/receipt-pilot/service.ts','utf8');
 const page=readFileSync('app/assinar-recebimentos/page.tsx','utf8');
 const drive=readFileSync('lib/server/receipt-pilot/drive.ts','utf8');
 const prep=service.slice(service.indexOf('async function makeDeclaration'),service.indexOf('async function declarations'));
 assert.match(prep,/knownMissing\?null:await db.get\(dp\)/);
 assert.match(prep,/await loadSignature\(db,b,memberId\)/);
 assert.match(prep,/generateDeclaration\(/);
 assert.doesNotMatch(prep,/finalizePdfs|sendReceipt|\.list\(/);
 assert.match(prep,/await drive.write\(hash\(id\+':issued'\),generatedBytes\)/);
 assert.match(prep,/if\(checked\)await checked\(tx\)/);
 assert.match(prep,/if\(prior\)\{assertDeclarationBinding\(prior.data,latest,memberId\);return prior.data;\}/);
 assert.match(prep,/canonicalJson\(record.file\)===canonicalJson\(file\)&&file.sha256===pdfHash\(generatedBytes\)/);
 assert.match(service,/!body.archived&&!body.candidate&&!record&&body.prepare===true/);
 assert.match(service,/if\(prepared.generatedBytes\)return pdfResponse\(prepared.generatedBytes/);
 assert.match(service,/const winningBytes=await prepared.drive!.read\(prepared.record.file\)/);
 assert.match(service,/await finalizePdfs\(req,\{\.\.\.body,termId:doc.termId\}\)/);
 const after=page.slice(page.indexOf('async function afterSigning'),page.indexOf('async function recordConcordance'));
 assert.match(after,/void finishAuxiliary\(latest,actor\)/);
 assert.doesNotMatch(after,/await finishConsolidatedPdfs|declaration-generate|send-receipt/);
 assert.match(after,/action:'declaration-download',token,prepare:true/);
 assert.match(drive,/const \[r,p\]=await Promise.all\(/);
 assert.match(drive,/ownerOnly\(acl.permissions\)/);
 assert.match(drive,/await read\(ref\);return ref/);
});
