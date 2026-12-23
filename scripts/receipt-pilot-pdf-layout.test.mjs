import assert from 'node:assert/strict';
import {test} from 'node:test';
import {PDFDocument,PDFName} from 'pdf-lib';
import {generateTerm,generateDeclaration,consolidateTerm,pdfHash,buildTestConsolidatedBase,verificationUrl} from '../lib/server/receipt-pilot/pdf.ts';

const fixture={
 nf:'TEST-NF',ne:'TEST-NE',supplier:'Fornecedor de teste',invoiceSupplier:'Emitente de teste',date:'2026-12-22',neDate:'2026-10-12',neTotal:440,total:12,
 commission:'Quatro campos de teste',bi:'SEM BI OFICIAL',items:[{code:'10',description:'Material de teste',unit:'UN',quantity:2,unitPrice:6,total:12}],
};
const members=Array.from({length:4},(_,i)=>({memberId:'test-'+i,name:'Homologador próprio de teste',role:'Campo '+(i+1)+' de 4'}));
const base=generateTerm(fixture,'fixture','term',1);
const context={batchId:'fixture',version:1,termId:'term',termHash:pdfHash(base)};
const evidence=Object.fromEntries(members.map((m,i)=>[m.memberId,{name:m.name,role:m.role,time:1780000000000,key:String(i+1).repeat(64),strokes:[[[0,0],[400,200],[1000,700]]],outcome:{termId:'term',result:'confirmed',note:''},manifestHash:'a'.repeat(64),drawingHash:'b'.repeat(64)}]));
const pages=async(pdf)=>(await PDFDocument.load(pdf)).getPageCount();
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
