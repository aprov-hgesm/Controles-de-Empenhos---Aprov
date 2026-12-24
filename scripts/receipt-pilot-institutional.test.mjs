import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PDFDocument,PDFArray,decodePDFRawStream} from 'pdf-lib';
import {sealHashedManifest,officialManifest,validReceiptPurpose,allowPilotBatch,requirePilotSigner,OFFICIAL_DECLARATION} from '../lib/server/receipt-pilot/domain.mjs';
import {bindDesignationForInstitution,designationBindingMatches,designationRevision} from '../lib/server/receipt-pilot/designations.mjs';
import {receiptPdfRevision} from '../lib/server/receipt-pilot/pdfRevision.mjs';
import {generateTerm,generateDeclaration,generateReport,consolidateTerm,pdfHash,buildTestConsolidatedBase} from '../lib/server/receipt-pilot/pdf.ts';
import {receiptMetrics} from '../features/receipt-pilot/receiptMetrics.mjs';
import {groupRemittances} from '../features/receipt-pilot/receiptRemittanceGroups.mjs';
import {projectReceiptProgress} from '../lib/server/receipt-pilot/backupProgress.mjs';
const member=(name)=>({nomeCompleto:name,postoGraduacao:'Sgt'});
const c={id:'commission',mesReferencia:'2026-12',boletimNumero:'220',boletimData:'2026-11-30',presidente:member('Pessoa A'),auxiliares:[member('Pessoa B')]};
const metadata={updateTime:'2026-12-24T18:00:00Z',data:{commissionId:c.id,revision:designationRevision(c),emails:['alpha@example.test','beta@example.test'],institutional:true}};
const members=[{memberId:'m1',name:'Sgt Pessoa A',legalName:'Pessoa A',role:'Presidente',email:metadata.data.emails[0]},{memberId:'m2',name:'Sgt Pessoa B',legalName:'Pessoa B',role:'1º Auxiliar',email:metadata.data.emails[1]}];
const snap={nf:'123',ne:'2026NE39',supplier:'Fornecedor',date:'2026-12-24',total:12,commission:'Sgt Pessoa A; Sgt Pessoa B',bi:'220 — 30/11/2026',receiptNumber:123,receiptYear:2026,items:[{description:'Tomate',unit:'KG',quantity:2,unitPrice:6,total:12}]};
const h='a'.repeat(64);
const binding=bindDesignationForInstitution(c,metadata).binding;
const records=[{termId:'term',invoiceId:'invoice',originalPdfHash:h,termPdfHash:h,snapshot:snap}];
const sealed=sealHashedManifest({batchId:'official',version:1,records,members,official:true,designationBinding:binding});
const batch={...sealed,synthetic:false,commissionId:c.id,createdAt:1,memberStates:{},fileRefs:{}};
test('institutional manifest purpose, exact individual accounts and no conversion from synthetic evidence',async()=>{
 assert.equal(officialManifest(batch),true);
 assert.equal(validReceiptPurpose(batch),true);
 assert.equal(validReceiptPurpose({...batch,synthetic:true}),false);
 assert.equal(validReceiptPurpose({...batch,manifest:{...batch.manifest,purpose:'HOMOLOGACAO_SEM_EFEITO_OFICIAL'}}),false);
 assert.equal(sealed.manifest.declaration,OFFICIAL_DECLARATION);
 assert.throws(()=>bindDesignationForInstitution(c,{...metadata,data:{...metadata.data,institutional:false}}));
 assert.equal(designationBindingMatches(binding,c,metadata,members,true),true);
 assert.equal(designationBindingMatches(binding,c,{...metadata,updateTime:'changed'},members,true),false);
 const p={designated:true,emails:['test@gmail.com','another@gmail.com']};
 assert.equal(allowPilotBatch(true,p),false);
 assert.equal(allowPilotBatch(false,p),true);
 const identity={uid:'person',email:members[0].email,signInProvider:'google.com'};
 assert.equal(requirePilotSigner(identity,p,members[0]).memberId,'m1');
 assert.throws(()=>requirePilotSigner(identity,p,members[1]));
 const progress=await projectReceiptProgress([{id:'official',data:batch}],async path=>path.startsWith('comissoes/')?{data:c}:metadata);
 assert.equal(progress.remittances[0].mode,'institutional');
 assert.equal(progress.remittances[0].designationState,'current');
 assert.doesNotMatch(JSON.stringify(progress),/alpha@example|beta@example/);
});
test('official reports/metrics exclude legacy fixtures and PDF revision changes when declarations complete',()=>{
 const test={id:'historic',synthetic:true,realInvoiceTest:true,documents:[{invoiceId:'legacy'}],members:[]};
 const live={id:'official',synthetic:false,documents:[{invoiceId:'real'}],members:[{}]};
 const metric=receiptMetrics([test,live],true);
 assert.equal(metric.activeNFCount,1);assert.equal(metric.reserved.size,2);
 assert.equal(groupRemittances([test,live],true).history[0].id,'historic');
 assert.equal(groupRemittances([test,live],true).active[0].id,'official');
 const states=Object.fromEntries(members.map(m=>[m.memberId,{signatureHash:h,govStatus:'pending'}]));
 const partial=receiptPdfRevision(members,states,{official:true});
 assert.equal(partial,receiptPdfRevision(members,{...states,m1:{signatureHash:h,govStatus:'archived'}},{official:true}));
 assert.notEqual(partial,receiptPdfRevision(members,{m1:{signatureHash:h,govStatus:'archived'},m2:{signatureHash:h,govStatus:'archived'}},{official:true}));
});
test('official actual PDF preserves originals, has no watermark, correct paragraph only after completion and separates exceptions',async()=>{
 const src=await PDFDocument.create();src.addPage();const original=await src.save();
 const term=generateTerm(snap,'official','term',1,true);
 const merged=await buildTestConsolidatedBase(term,[original,original],true);
 const context={batchId:'official',version:1,termId:'term',termHash:pdfHash(merged),official:true};
 const evidence=Object.fromEntries(members.map((m,i)=>[m.memberId,{name:m.name,role:m.role,time:1780000000000,key:String(i+1).repeat(64),strokes:[[[0,0],[500,500],[1000,1000]]],outcome:{termId:'term',result:'confirmed',note:''},manifestHash:h,drawingHash:h,method:'google-declaration'}]));
 const pending=await consolidateTerm(merged,context,members,evidence);
 const done=await consolidateTerm(merged,{...context,officialComplete:true},members,evidence);
 const exception=await consolidateTerm(merged,{...context,officialComplete:true},members,{...evidence,m2:{...evidence.m2,outcome:{termId:'term',result:'returned',note:'Divergência'}}});
 const decl=generateDeclaration({batchId:'official',version:1,id:'decl',member:members[0],time:1780000000000,manifestHash:h,official:true,rows:[{termId:'term',nf:snap.nf,ne:snap.ne,supplier:snap.supplier,termHash:h,key:h,outcome:{termId:'term',result:'confirmed',note:''}}]});
 const pdfText=async bytes=>{
  const pdf=await PDFDocument.load(bytes);const texts=[];
  for(const page of pdf.getPages()){const contents=page.node.Contents();if(!contents)continue;for(const ref of contents instanceof PDFArray?contents.asArray():[contents]){
    const raw=Buffer.from(decodePDFRawStream(pdf.context.lookup(ref)).decode()).toString('latin1');
    for(const match of raw.matchAll(/(?:\(([^\n]*?)\)|<([0-9a-fA-F]+)>)\s*Tj/g)){texts.push(match[2]?Buffer.from(match[2],'hex').toString('latin1'):match[1]);}
  }}
  return texts.join(' ').replace(/\s+/g,' ');
 };
 for(const pdf of [merged,pending,done,exception,decl])assert.doesNotMatch(await pdfText(pdf),/HOMOLOGA|SEM EFEITO OFICIAL|CÓPIA DE TESTE|de teste/i);
 assert.match(await pdfText(done),/Diante dos exames realizados, a Comissão de Recebimento DECLARA que os artigos constantes na presente Nota Fiscal foram recebidos de acordo com as especificações exigidas/);
 assert.doesNotMatch(await pdfText(pending),/DECLARA que os artigos/);
 assert.match(await pdfText(exception),/Divergência/);assert.doesNotMatch(await pdfText(exception),/DECLARA que os artigos/);
 assert.match(await pdfText(done),/Visto do FISCAL ADMINISTRATIVO/);
 assert.match(await pdfText(decl),/Declaro que examinei/);
 assert.match(await pdfText(generateTerm(snap,'test','term',1)),/HOMOLOGAÇÃO/);
 assert.equal((await PDFDocument.load(original)).getPageCount(),1);

});
test('institutional deployment never uses a personal test Gmail sender and keeps WhatsApp off',()=>{
 const service=readFileSync('lib/server/receipt-pilot/service.ts','utf8');
 assert.match(service,/institutional-not-configured/);
 assert.match(service,/receiptMailConfigured\(b\)/);
 assert.match(service,/slot\?\.email===identity.email/);
 assert.match(service,/tx.put\(termCounterPath/);
 assert.match(service,/await db.highestTermoNumero\(\)/);
 assert.match(service,/if\(realInvoiceTest\|\|!synthetic\)/);
 const stage=readFileSync('.github/workflows/emprovex-cloud-run-stage.yml','utf8');
 assert.match(stage,/EMPROVEX_RECEIPT_PILOT_WHATSAPP_ENABLED=0/);
});
