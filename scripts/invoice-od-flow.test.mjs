import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {createRequire} from 'node:module';
import ts from 'typescript';
const require=createRequire(import.meta.url);
const cache=new Map();
function load(path){
 const name=resolve(path); if(cache.has(name))return cache.get(name);
 const mod={exports:{}};cache.set(name,mod.exports);
 const js=ts.transpileModule(readFileSync(name,'utf8'),{fileName:name,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 new Function('require','module','exports',js)(id=>id.startsWith('.')?load(resolve(dirname(name),id+'.ts')):require(id),mod,mod.exports);
 return mod.exports;
}
const domain=load('features/notas-fiscais/domain/invoiceOperationalPending.ts');
const history=load('lib/invoiceHotHistory.ts');
const emp={id:'2026NE999',classification:'QR',items:[]};
const nf=(id,localizacaoAtual)=>({id,empenhoId:emp.id,localizacaoAtual});
const classes=domain.buildDefaultInvoicePendingClassDefinitions([emp]);
test('OD location is authoritative and never treated as liquidated or historical',()=>{
 const invoice={...nf('2','ORDENADOR_DESPESAS'),tesourariaDate:'2026-12-22',comissaoDate:'2026-12-20'};
 assert.equal(domain.getInvoiceOperationalPendingStage(invoice,emp,classes),'ordenador');
 assert.equal(history.getInvoiceOperationalLocation(invoice),'ORDENADOR_DESPESAS');
 assert.equal(history.isInvoiceOperationalRealtime(invoice),true);
 assert.ok(history.INVOICE_OPERATIONAL_LOCATIONS.includes('ORDENADOR_DESPESAS'));
 assert.equal(history.isInvoiceOperationalRealtime(nf('4','TESOURARIA')),false);
});
test('mixed NFs keep each record and explicit OD status; legacy fallback untouched',()=>{
 const fixtures=[nf('1','APROVISIONAMENTO'),nf('2','ORDENADOR_DESPESAS'),nf('3','COMISSAO'),nf('4','TESOURARIA')];
 const summary=domain.summarizeEmpenhoInvoicePending(emp,fixtures,classes,true);
 assert.equal(summary.count,3);
 assert.deepEqual(summary.ordenadorInvoiceIds,['2']);
 assert.match(summary.message,/no Ordenador de Despesas/);
 assert.match(summary.message,/envio ao Ordenador de Despesas/);
 assert.equal(domain.summarizeEmpenhoInvoicePending(emp,[fixtures[1]],classes,true).stage,'ordenador');
 assert.match(domain.summarizeEmpenhoInvoicePending(emp,[fixtures[2]],classes,false).message,/envio à Tesouraria/);
 assert.equal(domain.getInvoiceOperationalPendingStage({id:'5',tesourariaDate:'2026-12-22'},emp,classes),'none');
});
test('founder gate, entry points, persistence and palette stay scoped',()=>{
 const read=p=>readFileSync(p,'utf8');
 const view=read('features/notas-fiscais/components/NotasFiscaisView.tsx');
 const actions=read('features/notas-fiscais/hooks/useNotasFiscaisActions.ts');
 const scope=read('lib/firebaseSync.ts');
 assert.match(read('app/login/page.tsx'),/founderOdEnabled=\{calendarEnabled\}/);
 assert.match(read('app/login/page.tsx'),/calendarEnabled = founderIntegration && workspaceContext.status === 'sector' && workspaceContext.ug === '160416'/);
 assert.match(view,/founderOdEnabled && <option value="ORDENADOR_DESPESAS">/);
 assert.match(view,/founderOdEnabled && currentLocation !== 'ORDENADOR_DESPESAS'/);
 assert.match(actions,/toOd && !context.founderOdEnabled/);
 assert.match(actions,/localizacaoAtual === 'ORDENADOR_DESPESAS' && !context.founderOdEnabled/);
 assert.match(scope,/invoice.localizacaoAtual === 'ORDENADOR_DESPESAS' && \(scope.workspaceId !== HGESM_WORKSPACE_ID \|\| scope.ug !== HGESM_UG/);
 assert.match(actions,/toOd \? \{ ordenadorDate: new Date\(\).toISOString\(\) \} : \{ tesourariaDate:/);
 assert.match(actions,/editingInvoice\?\.ordenadorDate/);
 const css=read('features/inicio/components/InicioConstellation.module.css');
 assert.match(css,/\[data-founder-od='true'\] \.star\[data-invoice-pending='ordenador'\] \.core \{ color: #258bff/);
 assert.match(css,/\[data-founder-od='true'\] \.star\[data-invoice-pending='treasury'\] \.core \{ color: #ffd600/);
 assert.match(css,/\[data-founder-od='true'\] \.star\[data-invoice-pending='commission'\] \.core \{ color: #ff3b30/);
});
test('backup retains OD status/date without dropping other document fields',()=>{
 const read=p=>readFileSync(p,'utf8');
 const backup=read('lib/workspaceBackup.ts');
 assert.match(backup,/data: encodeBackupValue\(item.data\(\)\)/);
 assert.match(backup,/const invoice = \{\s*\.\.\.data,\s*recordKey: item.id/);
 assert.match(backup,/operationalDocRef\(scope, 'invoices', item.id\), invoice/);
 assert.match(read('lib/server/consulta-drive/manualLifecycle.ts'),/localizacaoAtual:old\?\.localizacaoAtual\|\|/);
});

test('historical Treasury NF resolves OD as complete, reference date never replaces recorded date',()=>{
 const ref='2026-12-21T15:00:00Z', recorded='2026-12-20T12:00:00Z';
 const old={...nf('6','TESOURARIA'),tesourariaDate:ref};
 assert.deepEqual(history.getInvoiceOdHistory(old),{completed:true,date:ref,source:'treasury-reference'});
 assert.equal(Object.hasOwn(old,'ordenadorDate'),false);
 assert.deepEqual(history.getInvoiceOdHistory({...old,ordenadorDate:recorded}),{completed:true,date:recorded,source:'recorded'});
 assert.deepEqual(history.getInvoiceOdHistory({tesourariaDate:ref}),{completed:true,date:ref,source:'treasury-reference'});
 assert.deepEqual(history.getInvoiceOdHistory(nf('7','TESOURARIA')),{completed:true,source:'treasury-location'});
 assert.deepEqual(history.getInvoiceOdHistory({...old,localizacaoAtual:'COMISSAO'}),{completed:false,source:'unrecorded'});
 assert.deepEqual(history.getInvoiceOdHistory({...old,localizacaoAtual:'ORDENADOR_DESPESAS',ordenadorDate:recorded}),{completed:false,date:recorded,source:'recorded'});
 assert.deepEqual(history.getInvoiceOdHistory(nf('8','APROVISIONAMENTO')),{completed:false,source:'unrecorded'});
 const view=readFileSync('features/notas-fiscais/components/NotasFiscaisView.tsx','utf8');
 const report=readFileSync('features/relatorios/hooks/useDocumentActions.ts','utf8');
 assert.match(view,/founderOdEnabled \? getInvoiceOdHistory\(inv\) : null/);
 assert.match(view,/odHistory.completed \? 'Etapa concluída'/);
 assert.match(view,/referência Tesouraria/);
 assert.match(report,/context.founderOdEnabled \? getInvoiceOdHistory\(inv\) : null/);
 assert.match(report,/ref\. Tes\./);
});
