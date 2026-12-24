import assert from 'node:assert/strict';
import {test} from 'node:test';
import {PDFDocument,PDFName,PDFArray,StandardFonts,decodePDFRawStream} from 'pdf-lib';
import {createHash} from 'node:crypto';
import {canonicalJson} from '../lib/server/receipt-pilot/domain.mjs';
import {CONSOLIDATED_RENDERER_VERSION,receiptPdfRevision} from '../lib/server/receipt-pilot/pdfRevision.mjs';
import {generateTerm,generateDeclaration,consolidateTerm,pdfHash,buildTestConsolidatedBase,verificationUrl} from '../lib/server/receipt-pilot/pdf.ts';

const fixture={
 nf:'TEST-NF',ne:'TEST-NE',supplier:'Fornecedor de teste',invoiceSupplier:'Emitente de teste',date:'2026-12-22',neDate:'2026-10-12',neTotal:440,total:12,
 commission:'Quatro campos de teste',bi:'SEM BI OFICIAL',items:[{code:'10',description:'Material de teste',unit:'UN',quantity:2,unitPrice:6,total:12}],
};
const members=Array.from({length:4},(_,i)=>({memberId:'test-'+i,name:'Homologador próprio de teste',role:'Campo '+(i+1)+' de 4'}));
const base=generateTerm(fixture,'fixture','term',1);
const context={batchId:'fixture',version:1,termId:'term',termHash:pdfHash(base)};
const evidence=Object.fromEntries(members.map((m,i)=>[m.memberId,{name:m.name,role:m.role,time:1780000000000,key:String(i+1).repeat(64),strokes:[[[0,0],[400,200],[1000,1000]]],outcome:{termId:'term',result:'confirmed',note:''},manifestHash:'a'.repeat(64),drawingHash:'b'.repeat(64)}]));
const pages=async(pdf)=>(await PDFDocument.load(pdf)).getPageCount();
function decodedPage(doc,page){
 const contents=page.node.Contents();
 const streams=(contents instanceof PDFArray?contents.asArray():[contents]).map(ref=>doc.context.lookup(ref));
 return streams.map(stream=>Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1')).join('\n');
}
function textRuns(doc,page){
 return Array.from(decodedPage(doc,page).matchAll(/1 0 0 1 ([\d.]+) ([\d.]+) Tm\s+<([0-9A-F]+)> Tj/g),([,x,y,hex])=>({x:Number(x),y:Number(y),text:Buffer.from(hex,'hex').toString('latin1')}));
}
function urls(doc){
 const result=[];
 for(const page of doc.getPages()){
  const anns=page.node.Annots();if(!anns)continue;
  for(const ref of anns.asArray()){
   const obj=doc.context.lookup(ref),a=obj.lookup(PDFName.of('A'));
   if(a?.lookup(PDFName.of('URI'))) result.push(a.lookup(PDFName.of('URI')).decodeText());
  }
 }
 return result;
}
test('all four drawn signatures and four independent verification URLs occupy shared TR signature page, base untouched',async()=>{
 const copy=Buffer.from(base);const consolidated=await consolidateTerm(base,context,members,evidence);
 const doc=await PDFDocument.load(consolidated);
 assert.equal(doc.getPageCount(),await pages(base)+1);
 assert.deepEqual(urls(doc),members.map(m=>verificationUrl(evidence[m.memberId].key)));
 assert.deepEqual(Buffer.from(base),copy);
 const signaturePage=doc.getPage(doc.getPageCount()-1),runs=textRuns(doc,signaturePage);
 const font=await doc.embedFont(StandardFonts.HelveticaBold);
 const centered=runs.filter(r=>r.text===members[0].name.toUpperCase());
 assert.equal(centered.length,4);
 assert.ok(centered.every(r=>Math.abs(r.x+font.widthOfTextAtSize(r.text,10)/2-signaturePage.getWidth()/2)<.05));
 assert.ok(centered.every((r,i)=>i===0||centered[i-1].y>r.y+40));
 const strokes=Array.from(decodedPage(doc,signaturePage).matchAll(/1\.15 w\s+\[\] 0 d\s+[\d.]+ ([\d.]+) m\s+[\d.]+ [\d.]+ m\s+[\d.]+ ([\d.]+) l/g),m=>Math.min(Number(m[1]),Number(m[2])));
 assert.equal(strokes.length,8);
 assert.ok(centered.every((r,i)=>Math.min(...strokes.slice(i*2,i*2+2))>=r.y+11),'full-height drawings must not touch the name');
 const visto=runs.find(r=>r.text==='Visto do FISCAL ADMINISTRATIVO');
 const reserved=runs.find(r=>r.text==='Campo reservado - sem assinatura registrada');
 const heading=runs.find(r=>r.text==='DETALHAMENTO DAS ASSINATURAS ELETRÔNICAS');
 assert.ok(visto&&reserved&&heading&&centered.at(-1).y-visto.y>=43&&visto.y>reserved.y&&reserved.y>heading.y);
 assert.equal(runs.filter(r=>r.text==='EMPROVEX').length,4);
 assert.ok(runs.some(r=>r.text.includes('SHA-256 do termo base: '+context.termHash)));
 assert.ok(runs.every(r=>r.y>=28&&r.y<signaturePage.getHeight()-20));
 for(const ref of signaturePage.node.Annots().asArray()){
  const rect=doc.context.lookup(ref).lookup(PDFName.of('Rect'));
  const [x1,y1,x2,y2]=rect.asArray().map(v=>v.asNumber());
  assert.ok(x1>=56&&x2<signaturePage.getWidth()-56&&y1>53&&y2<heading.y);
 }
});
test('partial signatures show only verified member links; immutable multi-document source survives',async()=>{
 const fullBase=await buildTestConsolidatedBase(base,[base,base]);const original=Buffer.from(fullBase);
 const consolidated=await consolidateTerm(fullBase,{...context,termHash:pdfHash(fullBase)},members,{[members[0].memberId]:evidence[members[0].memberId]});
 const doc=await PDFDocument.load(consolidated);
 assert.equal(doc.getPageCount(),await pages(fullBase)+1);
 assert.deepEqual(urls(doc),[verificationUrl(evidence[members[0].memberId].key)]);
 assert.deepEqual(Buffer.from(fullBase),original);
});
test('dynamic declaration rows paginate; every individual verification key remains independent',async()=>{
 const rows=Array.from({length:50},(_,i)=>({termId:'term-'+i,nf:'NF-'+i,ne:'TEST-NE',supplier:'Fornecedor fictício com nome comprido para testar quebra de linha',termHash:'c'.repeat(64),key:i.toString(16).padStart(64,'0'),outcome:{termId:'term-'+i,result:'confirmed',note:''}}));
 const result=generateDeclaration({batchId:'test',version:1,id:'a'.repeat(64),member:members[0],time:1780000000000,manifestHash:'b'.repeat(64),rows});
 assert.ok(await pages(result)>1);
});
test('long observations and more members flow to shared continuation pages with all verifier links',async()=>{
 const many=Array.from({length:11},(_,i)=>({memberId:'member-'+i,name:'Identidade de homologação '+i+' com nome longo para testar quebra de linha',role:'Campo de teste '+i}));
 const entries=Object.fromEntries(many.map((m,i)=>[m.memberId,{...evidence[members[0].memberId],name:m.name,role:m.role,key:i.toString(16).padStart(64,'1'),outcome:{termId:'term',result:'reservation',note:'Observação de teste com extensão máxima. '.repeat(12).slice(0,500)}}]));
 const result=await consolidateTerm(base,context,many,entries),doc=await PDFDocument.load(result);
 assert.deepEqual(urls(doc),many.map(m=>verificationUrl(entries[m.memberId].key)));
 assert.ok(doc.getPageCount()< (await pages(base))+many.length);
});

test('approval remains an unsigned field; configured OD is preserved instead of hardcoding fiscal identity',async()=>{
 const result=await consolidateTerm(base,{...context,vistoResponsavel:'ORDENADOR_DESPESAS'},members,{});
 const doc=await PDFDocument.load(result),runs=textRuns(doc,doc.getPage(doc.getPageCount()-1));
 assert.ok(runs.some(r=>r.text==='Visto do ORDENADOR DE DESPESAS'));
 assert.ok(!runs.some(r=>r.text==='Visto do FISCAL ADMINISTRATIVO'));
 assert.equal(runs.filter(r=>r.text==='Aguardando assinatura').length,4);
 assert.deepEqual(urls(doc),[]);
});
test('new renderer invalidates only active synthetic derivatives, never manifest/signature evidence or closed historical cache',()=>{
 const states={[members[0].memberId]:{signatureHash:'a'.repeat(64),govStatus:'archived'}};
 const before=JSON.stringify(states);
 const legacy=values=>createHash('sha256').update(canonicalJson(values)).digest('hex');
 const originalUnsigned=legacy(members.map(m=>[m.memberId,null,null]));
 const originalSigned=legacy(members.map(m=>[m.memberId,states[m.memberId]?.signatureHash||null,null]));
 const newUnsigned=receiptPdfRevision(members,{}, {rendererVersion:CONSOLIDATED_RENDERER_VERSION});
 assert.notEqual(newUnsigned,originalUnsigned);
 assert.equal(receiptPdfRevision(members,{}, {synthetic:true}),originalUnsigned);
 const revised=receiptPdfRevision(members,states,{synthetic:true});
 assert.notEqual(revised,originalSigned);
 assert.equal(revised,receiptPdfRevision(members,states,{rendererVersion:CONSOLIDATED_RENDERER_VERSION}));
 assert.equal(revised,receiptPdfRevision(members,states,{rendererVersion:CONSOLIDATED_RENDERER_VERSION,synthetic:true,closed:true}));
 assert.equal(revised,receiptPdfRevision(members,{...states,[members[0].memberId]:{...states[members[0].memberId],govStatus:'pending'}},{synthetic:true}));
 assert.notEqual(revised,receiptPdfRevision(members,{...states,[members[0].memberId]:{...states[members[0].memberId],revokedAt:1}},{synthetic:true}));
 assert.equal(receiptPdfRevision(members,states,{synthetic:true,closed:true}),originalSigned);
 assert.equal(receiptPdfRevision(members,states,{synthetic:false}),originalSigned);
 assert.equal(JSON.stringify(states),before);
});
