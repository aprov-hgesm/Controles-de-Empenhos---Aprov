import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {receiptPdfDiagnostic} from '../lib/server/receipt-pilot/sourcePdfDiagnostic.mjs';
test('identifies NF and NE, preserves safe canonical PDF errors and suppresses internal details',()=>{
 assert.equal(receiptPdfDiagnostic({nf:'3072',ne:'2026NE139',kind:'PDF da NF',status:403,reason:'Documento fora do armazenamento privado autorizado.'}),'NF 3072 · NE 2026NE139 — PDF da NF: Documento fora do armazenamento privado autorizado.');
 assert.match(receiptPdfDiagnostic({nf:'3105',ne:'2026NE68',kind:'PDF da NF',status:401,reason:'random'}),/Reconecte o Drive/);
 assert.doesNotMatch(receiptPdfDiagnostic({nf:'3105',ne:'2026NE68',kind:'PDF da NF',status:503,reason:'secret token 123'}),/secret|token/);
});
test('legacy fiscal download stays in authenticated founder workspace and uses canonical validator; imported D4 keeps reservation checks',()=>{
 const service=readFileSync('lib/server/receipt-pilot/service.ts','utf8');
 const fn=service.slice(service.indexOf('async function sourcePdf'),service.indexOf('async function supportingPdf'));
 assert.match(fn,/invoice.fiscalDriveService===true\s*\?await downloadInvoice\(request\)/);
 assert.match(fn,/await invoicePdfDownload\(request,/);
 assert.match(fn,/authorize:async\(\)=>db.scope/);
 assert.match(fn,/scope.workspace===PILOT_WORKSPACE_ID&&scope.ug===PILOT_UG&&requestedKey===key/);
 assert.match(fn,/\(invoice.recordKey\|\|invoice.id\)===key&&\(!invoice.fiscalUg\|\|invoice.fiscalUg===scope.ug\)/);
 assert.match(fn,/fiscalStorage\(db,req\)/);
 assert.match(fn,/receiptPdfDiagnostic\(\{nf:invoice.id,ne:invoice.empenhoId/);
 const prepare=service.slice(service.indexOf('export async function createBatch'),service.indexOf('export async function issueInvite'));
 assert.match(prepare,/const \{db,identity\}=await admin\(req\)/);
 assert.match(prepare,/sourcePdf\(db,req,id,invoice\)/);
 assert.match(prepare,/kind:'PDF da NE ou anexos'/);
});
