import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash,X509Certificate} from 'node:crypto';
import {PDFDocument,PDFArray,decodePDFRawStream} from 'pdf-lib';
import {GOV_DIRECT,sealHashedManifest,officialManifest,declarationArchived,publicDeclarationRef,publicVerificationRecord,termSignatureKey,declarationKey} from '../lib/server/receipt-pilot/domain.mjs';
import {bindDesignationForDirect,designationBindingMatches} from '../lib/server/receipt-pilot/designations.mjs';
import {receiptLinksIssued,receiptDispatched,mayCancelUnissuedReceipt} from '../lib/server/receipt-pilot/dispatch.mjs';
import {receiptMetrics} from '../features/receipt-pilot/receiptMetrics.mjs';
import {projectReceiptProgress} from '../lib/server/receipt-pilot/backupProgress.mjs';
import {generateDeclaration,generateTerm,consolidateTerm,pdfHash} from '../lib/server/receipt-pilot/pdf.ts';
import {GOV_CHAIN} from '../lib/server/receipt-pilot/govTrust.mjs';
const c={id:'bi',mesReferencia:'2026-12',boletimNumero:'220',boletimData:'2026-12-01',presidente:{postoGraduacao:'Sgt',nomeCompleto:'Pessoa Um'},auxiliares:[{postoGraduacao:'Cb',nomeCompleto:'Pessoa Dois'}]};
const h='a'.repeat(64),members=[{memberId:'m1',name:'Sgt Pessoa Um',legalName:'Pessoa Um',role:'Presidente',email:''},{memberId:'m2',name:'Cb Pessoa Dois',legalName:'Pessoa Dois',role:'Auxiliar',email:''}];
const snapshot={nf:'123',ne:'2026NE39',supplier:'Fixture',date:'2026-12-29',total:12,bi:'220',commission:'Comissão',items:[{description:'Tomate',unit:'KG',quantity:2,unitPrice:6,total:12}]};
const binding=bindDesignationForDirect(c).binding;
function make(n=1){return {...sealHashedManifest({batchId:'direct-1',version:1,records:Array.from({length:n},(_,i)=>({termId:'term-'+i,invoiceId:'nf-'+i,originalPdfHash:h,termPdfHash:h,snapshot})),official:true,members,designationBinding:binding,signatureFlow:GOV_DIRECT}),synthetic:false,createdAt:Date.now(),commissionId:c.id,fileRefs:{},memberStates:{}};}
test('direct Gov.br seals exact BI rather than Gmail; old official flow still needs unique real emails',()=>{
 assert(officialManifest(make()));
 assert.throws(()=>sealHashedManifest({batchId:'legacy',version:1,records:make().manifest.documents,official:true,members,designationBinding:binding}));
 assert.throws(()=>bindDesignationForDirect({...c,auxiliares:[c.presidente]}));
 assert(designationBindingMatches(binding,c,null,members,true));
 assert(!designationBindingMatches(binding,{...c,boletimNumero:'221'},null,members,true));
 for(const n of [1,5,12,32,50]){
  const b=make(n);assert.equal(b.manifest.documents.length,n);
  assert.equal(new Set(b.manifest.documents.flatMap(d=>members.map(m=>termSignatureKey({batchId:b.manifest.batchId,version:1,memberId:m.memberId,termId:d.termId})))).size,n*members.length);
 }
});
test('direct declaration dispatch is not a Google invitation, and is not eligible for unissued cancellation',async()=>{
 const b=make();
 assert(mayCancelUnissuedReceipt(b));assert(!receiptLinksIssued(b));
 const sent={...b,directDispatchedAt:1,memberStates:{m1:{declarationReady:true,govStatus:'pending'}}};
 assert(!mayCancelUnissuedReceipt(sent));assert(!receiptLinksIssued(sent));assert(receiptDispatched(sent));
 const progress=await projectReceiptProgress([{id:b.manifest.batchId,data:sent}],async()=>({data:c}));
 const r=progress.remittances[0];assert.equal(r.signatureFlow,GOV_DIRECT);assert(r.dispatched);assert(!r.linksIssued);assert.equal(r.members[0].signatureStatus,'pending');assert.equal(r.members[0].govStatus,'pending');assert.equal(r.members[0].linkStatus,'not-issued');
 assert(receiptMetrics([{...r,synthetic:false,documents:b.manifest.documents}],true).issued.has(b.manifest.documents[0].invoiceId));
});
test('only actual trusted direct declaration is publicly linked; revoke or wrong artifact blocks disclosure',()=>{
 const b=make(),memberId='m1',id=declarationKey({batchId:b.manifest.batchId,version:1,memberId}),key=termSignatureKey({batchId:b.manifest.batchId,version:1,memberId,termId:'term-0'});
 const e={key,batchId:b.manifest.batchId,version:1,memberId,manifestHash:b.manifestHash,termPdfHash:h,declarationId:id,signatureHash:h,name:members[0].name,role:'Presidente',time:3,method:GOV_DIRECT,outcome:{result:'confirmed'}};
 const d={id,batchId:b.manifest.batchId,version:1,memberId,manifestHash:b.manifestHash,signatureHash:h,keys:[key],method:GOV_DIRECT,status:'archived',validationMethod:'gov-direct-chain-integrity',verification:{cryptographicIntegrity:true,trustVerified:true},archive:{sha256:h,key:createHash('sha256').update(id+':returned').digest('hex')}};
 const state={signatureHash:h,archiveHash:h};
 assert(declarationArchived(d));assert(publicDeclarationRef(e,b,state,d));assert.equal(publicVerificationRecord(e,b,state,d).method,'Declaração de recebimento assinada via Gov.br');
 assert(!declarationArchived({...d,verification:{cryptographicIntegrity:true,trustVerified:false}}));
 assert.equal(publicDeclarationRef(e,b,{...state,revokedAt:1},d),null);assert.equal(publicDeclarationRef(e,b,state,{...d,keys:[]}),null);
});
test('declaration is generated before any signature, has item detail, stable exact bytes and correct derivative seal',async()=>{
 const b=make(),m=members[0],row={termId:'term-0',nf:snapshot.nf,ne:snapshot.ne,supplier:snapshot.supplier,termHash:h,key:h,outcome:{termId:'term-0',result:'confirmed',note:''},items:snapshot.items,bi:snapshot.bi};
 const input={batchId:'direct-1',version:1,id:h,member:m,time:b.createdAt,manifestHash:b.manifestHash,official:true,direct:true,rows:[row]};
 const bytes=generateDeclaration(input);assert.equal(pdfHash(bytes),pdfHash(generateDeclaration(input)));
 const texts=async bytes=>{const pdf=await PDFDocument.load(bytes),lines=[];for(const page of pdf.getPages()){const c=page.node.Contents();if(!c)continue;for(const ref of c instanceof PDFArray?c.asArray():[c]){const raw=Buffer.from(decodePDFRawStream(pdf.context.lookup(ref)).decode()).toString('latin1');for(const match of raw.matchAll(/(?:\(([^\n]*?)\)|<([0-9a-fA-F]+)>)\s*Tj/g))lines.push(match[2]?Buffer.from(match[2],'hex').toString('latin1'):match[1]);}}return lines.join(' ');}
 const text=await texts(bytes);assert.match(text,/atesto individualmente/);assert.match(text,/Tomate/);assert.doesNotMatch(text,/confirmo, individualmente, as assinaturas eletrônicas registradas/);
 const base=generateTerm(snapshot,b.manifest.batchId,'term-0',1,true),signed=await consolidateTerm(base,{batchId:b.manifest.batchId,version:1,termId:'term-0',termHash:h,official:true},members,{m1:{name:m.name,role:m.role,time:b.createdAt,key:h,strokes:[],outcome:row.outcome,manifestHash:b.manifestHash,drawingHash:h,method:GOV_DIRECT}});
 const rendered=await texts(signed);assert.match(rendered,/Declaração Gov.br vinculada/);assert.match(rendered,/Recebimento atestado via declaração Gov.br/);assert.doesNotMatch(rendered,/Google \+ Passkey/);
});
test('pinned chain is the official self-signed root with its two verified intermediates',()=>{
 const [root,intermediate,leaf]=GOV_CHAIN.map(p=>new X509Certificate(p));
 assert(root.ca&&root.subject===root.issuer&&root.verify(root.publicKey));assert(intermediate.verify(root.publicKey));assert(leaf.verify(intermediate.publicKey));
});
test('direct upload is operator-only, verifies chain before atomic evidence, never uses a drawing or Google credential',()=>{
 const s=readFileSync('lib/server/receipt-pilot/service.ts','utf8'),direct=s.slice(s.indexOf('async function directDeclarations'),s.indexOf('async function declarations(req'));
 assert.match(direct,/await admin\(req\)/);assert.match(direct,/await verifyDirectGovArchive\(original,signed\)/);assert.match(direct,/verification.trustVerified/);assert.match(direct,/receiptSourceFingerprint/);assert.match(direct,/tx.put\(sp,signature\)/);assert.match(direct,/method:GOV_DIRECT,googleVerified:false,userVerified:false/);assert.match(direct,/drawingJson:'\[\]'/);
 assert(direct.indexOf('await verifyDirectGovArchive')<direct.indexOf('tx.put(sp,signature)'));
 assert.match(s,/!directGov\(b\)&&!b.supersededBy/);
});
