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
 if(!contents)return "";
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
test('four signatures have wide separate fields, fiscal Gov.br space, compact sealed evidence and independent links',async()=>{
 const copy=Buffer.from(base),consolidated=await consolidateTerm(base,context,members,evidence);
 const doc=await PDFDocument.load(consolidated),font=await doc.embedFont(StandardFonts.HelveticaBold);
 const all=doc.getPages().flatMap((p,i)=>textRuns(doc,p).map(r=>({...r,page:i})));
 const centered=all.filter(r=>r.text===members[0].name.toUpperCase());
 assert.equal(centered.length,4);
 assert.ok(centered.every(r=>Math.abs(r.x+font.widthOfTextAtSize(r.text,10)/2-doc.getPage(r.page).getWidth()/2)<.05));
 assert.ok(centered.every((r,i)=>i===0||centered[i-1].page!==r.page||centered[i-1].y-r.y>=100));
 const visto=all.find(r=>r.text==='Visto do FISCAL ADMINISTRATIVO'),reserved=all.find(r=>r.text==='Campo reservado à assinatura Gov.br');
 assert.ok(visto&&reserved&&visto.page===reserved.page&&visto.y>reserved.y);
 assert.ok(visto.page!==centered.at(-1).page||centered.at(-1).y-visto.y>=100);
 assert.equal(all.filter(r=>r.text==='Verificar assinatura e declaração Gov.br').length,4);
 const draws=doc.getPages().flatMap((p,i)=>Array.from(decodedPage(doc,p).matchAll(/1\.15 w\s+\[\] 0 d\s+[\d.]+ ([\d.]+) m\s+[\d.]+ [\d.]+ m\s+[\d.]+ ([\d.]+) l/g),m=>({page:i,y:Math.min(Number(m[1]),Number(m[2]))})));
 assert.equal(draws.length,8);assert.ok(centered.every((r,i)=>draws.slice(i*2,i*2+2).every(d=>d.page===r.page&&d.y>=r.y+11)));
 assert.ok(doc.getPages().some(p=>/\/Image-[^ ]+ Do/.test(decodedPage(doc,p))), 'seal PNG embedded');
 assert.deepEqual(urls(doc),members.map(m=>verificationUrl(evidence[m.memberId].key)));
 assert.ok(doc.getKeywords().includes(context.termHash));
 assert.ok(doc.getKeywords().includes(evidence[members[0].memberId].drawingHash));
 assert.ok(!all.some(r=>r.text.startsWith('SHA-256 do desenho:')));
 assert.deepEqual(Buffer.from(base),copy);
 for(const p of doc.getPages()){
  const runs=textRuns(doc,p);assert.ok(runs.every(r=>r.y>=28&&r.y<p.getHeight()-20));
  for(const ref of p.node.Annots()?.asArray()||[]){
   const rect=doc.context.lookup(ref).lookup(PDFName.of('Rect'));
   const [x1,y1,x2,y2]=rect.asArray().map(v=>v.asNumber());
   assert.ok(x1>=56&&x2<p.getWidth()-56&&y1>53&&y2<p.getHeight()-20);
  }
 }
});
test('existing generated TR final-page space is reused, originals untouched, only evidence actually signed is linked',async()=>{
 const multi=generateTerm({...fixture,items:Array.from({length:10},(_,i)=>({...fixture.items[0],description:'Item de teste '+i}))},'fixture','term',1);
 const fullBase=await buildTestConsolidatedBase(multi,[base,base]),original=Buffer.from(fullBase);
 const last=(await pages(fullBase))-1;
 const consolidated=await consolidateTerm(fullBase,{...context,termHash:pdfHash(fullBase)},members.slice(0,3),{[members[0].memberId]:evidence[members[0].memberId]});
 const doc=await PDFDocument.load(consolidated);
 assert.ok(textRuns(doc,doc.getPage(last)).some(r=>r.text==='6. ASSINATURAS E PARECER FINAL'),'signatures start on last TR page, not after mostly blank page');
 const page=doc.getPage(last),raw=decodedPage(doc,page),heading=textRuns(doc,page).find(r=>r.text==='6. ASSINATURAS E PARECER FINAL');
 assert.ok(Math.abs(heading.x-56.7)<.05,'same left margin as prior TR sections');
 const hex=Buffer.from(heading.text,'latin1').toString('hex').toUpperCase();
 const block=raw.match(new RegExp('BT\\n((?:(?!\\bET\\b)[\\s\\S])*?)<'+hex+'> Tj'))?.[1]||'';
 assert.match(block,/0 0\.1568627450980392[\d]* 0\.5568627450980392[\d]* rg/);
 assert.match(block,/\/Helvetica-Bold-[^ ]+ 10 Tf/);
 assert.match(raw,/0\.850393700787401[\d]* w/);

 assert.deepEqual(urls(doc),[verificationUrl(evidence[members[0].memberId].key)]);
 assert.deepEqual(Buffer.from(fullBase),original);
});
test('unrecognized final page is not overwritten by signatures',async()=>{
 const arbitrary=await PDFDocument.create();arbitrary.addPage([595.28,841.89]);const initial=await arbitrary.save();
 const result=await consolidateTerm(initial,context,members.slice(0,1),{});
 const doc=await PDFDocument.load(result);assert.ok(doc.getPageCount()>1);
 assert.equal(textRuns(doc,doc.getPage(0)).length,0);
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
 const doc=await PDFDocument.load(result),runs=doc.getPages().flatMap(p=>textRuns(doc,p));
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
 const priorV2=legacy(['receipt-consolidated-renderer',2,members.map(m=>[m.memberId,states[m.memberId]?.signatureHash||null,null])]);
 assert.equal(receiptPdfRevision(members,states,{rendererVersion:2,synthetic:true,closed:true}),priorV2);
 assert.equal(receiptPdfRevision(members,states,{rendererVersion:2,synthetic:true}),revised);
 const priorV3=legacy(['receipt-consolidated-renderer',3,members.map(m=>[m.memberId,states[m.memberId]?.signatureHash||null,null])]);
 assert.equal(receiptPdfRevision(members,states,{rendererVersion:3,synthetic:true,closed:true}),priorV3);
 assert.equal(receiptPdfRevision(members,states,{rendererVersion:3,synthetic:true}),revised);
 assert.equal(revised,receiptPdfRevision(members,{...states,[members[0].memberId]:{...states[members[0].memberId],govStatus:'pending'}},{synthetic:true}));
 assert.notEqual(revised,receiptPdfRevision(members,{...states,[members[0].memberId]:{...states[members[0].memberId],revokedAt:1}},{synthetic:true}));
 assert.equal(receiptPdfRevision(members,states,{synthetic:true,closed:true}),originalSigned);
 assert.equal(receiptPdfRevision(members,states,{synthetic:false}),originalSigned);
 assert.equal(JSON.stringify(states),before);
});
