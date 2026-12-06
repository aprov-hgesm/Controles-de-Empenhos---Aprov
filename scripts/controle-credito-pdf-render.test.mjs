import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import ts from 'typescript';
const require=createRequire(import.meta.url);
const source=readFileSync(new URL('../lib/controle-credito/reports/creditPdf.ts',import.meta.url),'utf8');
const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function load(code){
  const module={exports:{}};
  new Function('require','module','exports',code)(require,module,module.exports);
  return module.exports;
}
test('credit report progress renders a real PDF and keeps black fill',()=>{
  assert.match(source,/setFillColor\('#000000'\)/);
  const {jsPDF}=require('jspdf');
  const pdf=new jsPDF();
  pdf.setFillColor(0);
  const before=pdf.getFillColor();
  pdf.setFillColor('#000000');
  assert.equal(pdf.getFillColor(),before);
  const {creditReportPdf}=load(js);
  const output=creditReportPdf({ug:'000001',role:'gestor'},'Teste fictício',[{kind:'progress',label:'Uso',value:'30%',percent:30}],2026);
  assert.ok(output.length>1000);
  assert.equal(Buffer.from(output).subarray(0,5).toString(),'%PDF-');
});
