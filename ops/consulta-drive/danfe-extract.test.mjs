import test from 'node:test';
import assert from 'node:assert/strict';
import { jsPDF } from 'jspdf';
import { execFileSync } from 'node:child_process';
import { mkdtempSync,writeFileSync,readFileSync,rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { extractDanfe } from './danfe-extract.mjs';
const lines=['DANFE SINTETICO','EMITENTE CNPJ: 11111111000191','DESTINATARIO CNPJ: 22222222000191','SERIE: 1','NUMERO: 123','EMISSAO: 01/01/2026','TOTAL DA NF-E: 10,00','ITEM: ITEM A | UN | 2 | 5,00 | 10,00'];
function textPDF(){const doc=new jsPDF();doc.setFontSize(16);doc.text(lines,20,30,{lineHeightFactor:1.7});return Buffer.from(doc.output('arraybuffer'));}
test('PDF textual real conserva campos legíveis e nunca confirma automaticamente',()=>{
 const data=extractDanfe(textPDF());assert.equal(data.method,'text');assert.equal(data.metadata.emitente,'11111111000191');assert.equal(data.metadata.destinatario,'22222222000191');assert.equal(data.metadata.serie,'1');assert.equal(data.metadata.numero,'123');assert.equal(data.metadata.itens.length,1);assert.equal(data.metadata.reviewed,false);
});
test('PDF de foto real (raster, sem camada de texto) aciona OCR ou revisão explícita',t=>{
 const dir=mkdtempSync(join(tmpdir(),'prisma-photo-test-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const file=join(dir,'original.pdf'),base=join(dir,'photo');writeFileSync(file,textPDF());
 execFileSync('pdftoppm',['-singlefile','-scale-to','2000','-png',file,base]);
 const doc=new jsPDF();doc.addImage(readFileSync(base+'.png'),'PNG',0,0,210,297);const data=extractDanfe(Buffer.from(doc.output('arraybuffer')));
 assert.equal(data.method,'ocr');assert.equal(data.metadata.reviewed,false);
 assert.ok(data.metadata.numero==='123'||data.metadata.warnings.some(w=>w.startsWith('numero:')));
});
