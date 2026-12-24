import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {receiptSourceFingerprint,deriveInvoiceReceiptStatus} from '../lib/server/receipt-pilot/invoiceDocumentIdentity.mjs';
const invoice={id:'1',empenhoId:'NE1',supplier:'Fornecedor',issueDate:'2026-12-22',totalValue:20,items:[{itemId:'i',quantity:2,subtotal:20}],termoNumero:12,termoEmissaoDate:'2026-12-23',notaFiscalPdf:{id:'pdf',size:100,storage:{sha256:'a'.repeat(64),objectKey:'doc'}}};
const ne={id:'NE1',supplier:'Fornecedor',date:'2026-11-22',items:[{id:'i',quantity:10,unitPrice:10,name:'Material',unit:'KG',received:2}]};
test('receipt snapshot detects changed TR date, data and PDF but excludes ordinary locality/balance movement',()=>{
 const base=receiptSourceFingerprint(invoice,ne);
 assert.equal(base,receiptSourceFingerprint({...invoice,localizacaoAtual:'TESOURARIA',tesourariaDate:'2026-12-24'}, {...ne,items:[{...ne.items[0],received:5}]}));
 for(const change of [{termoEmissaoDate:'2026-12-24'},{totalValue:22},{notaFiscalPdf:{...invoice.notaFiscalPdf,storage:{...invoice.notaFiscalPdf.storage,sha256:'b'.repeat(64)}}},{items:[{...invoice.items[0],quantity:3}]}])assert.notEqual(base,receiptSourceFingerprint({...invoice,...change},ne));
 assert.notEqual(base,receiptSourceFingerprint(invoice,{...ne,items:[{...ne.items[0],name:'Diferente'}]}));
});
test('four signatures, partial, revoked and returned stay distinct from declarations and latest PDF',()=>{
 const pending={time:null,govStatus:'pending'},signed={time:1,govStatus:'pending'},archived={time:2,govStatus:'archived'};
 const partial=deriveInvoiceReceiptStatus([signed,pending,pending,pending],['confirmed',null,null,null],false,true);
 assert.equal(partial.signed,1);assert.equal(partial.allSigned,false);assert.equal(partial.pdfReady,false);
 const full=deriveInvoiceReceiptStatus([signed,signed,signed,signed],Array(4).fill('confirmed'),true,true);
 assert.equal(full.allSigned,true);assert.equal(full.allConfirmed,true);assert.equal(full.allDeclarations,false);assert.equal(full.synthetic,true);
 const exception=deriveInvoiceReceiptStatus([archived,archived,archived,archived],['confirmed','reservation','confirmed','returned'],true,true);
 assert.equal(exception.hasException,true);assert.equal(exception.allConfirmed,false);assert.equal(exception.allDeclarations,true);
 const revoked=deriveInvoiceReceiptStatus([archived,{...archived,revokedAt:3},signed,signed],Array(4).fill('confirmed'),false,true);
 assert.equal(revoked.signed,3);assert.equal(revoked.allSigned,false);assert.equal(revoked.govArchived,1);
});
test('latest consolidated PDF checks lock, fingerprint and exact signature revision before returning; traditional path rechecks active remessa',()=>{
 const service=readFileSync('lib/server/receipt-pilot/service.ts','utf8');
 assert.match(service,/case 'invoice-current-pdf':return currentInvoicePdf/);
 assert.match(service,/await finalizePdfs\(req,\{batchId:b.manifest.batchId,termId:term.termId\}\)/);
 assert.match(service,/signatureSet\(confirmed.b\)!==currentRevision/);
 assert.match(service,/await assertReceiptSourceCurrent\(db,id,term\);\s*const confirmed=await activeInvoiceReceipt/);
 assert.match(service,/requireFiscal\(b.synthetic===true,403/);
 const actions=readFileSync('features/relatorios/hooks/useDocumentActions.ts','utf8');
 assert.ok(actions.indexOf("action:'invoice-lock-status'")<actions.indexOf('await ensureTermoRecebimentoAssignment('));
 assert.match(actions,/if\(status.active\)\{[\s\S]*?if\(mode==='traditional'\).*?return;[\s\S]*?detached=true;/);
 assert.match(actions,/if \(user && !detached\) \{/);
 assert.match(actions,/if\(!detached\)setInvoices/);
 assert.match(actions,/VIA AVULSA — SEM EFEITO DE RECEBIMENTO/);
 assert.match(actions,/!detached && sim/);
 const view=readFileSync('features/notas-fiscais/components/NotasFiscaisView.tsx','utf8');
 assert.match(view,/activeRemessa=\{!!receiptRemessa && commissionMigrated && founderOdEnabled\}/);
 assert.ok(view.indexOf('Documento de Liquidação Consolidada')<view.indexOf('<InvoiceReceiptCard'));
 assert.match(view,/const ItemsContainer=commissionMigrated && founderOdEnabled \? 'details' : 'div'/);
 assert.match(view,/Itens Conciliados \(\{inv.items.length\}\)/);
 assert.match(view,/Exibir itens/);assert.match(view,/Recolher itens/);
 assert.match(view,/<ItemsContainer className=/);
 assert.doesNotMatch(view,/<ItemsContainer[^>]*\sopen=/);

 assert.match(view,/receiptRemessa \? 'Use o consolidado assinado abaixo'/);
 assert.match(view,/hasActive\?60000:300000/);
 assert.match(view,/Atualizar assinaturas da Comissão/);
 assert.match(view,/document.visibilityState==='hidden'/);
 const card=readFileSync('features/receipt-pilot/InvoiceReceiptCard.tsx','utf8');
 assert.match(card,/Somente homologação. Não utilizar para liquidação\/SPED/);
 assert.match(card,/action:'invoice-current-pdf'/);
 assert.match(card,/Baixar consolidado assinado/);
 assert.match(card,/aria-label="Progresso da assinatura"/);
});

test('rendered independent fields distinguish partial, complete and traditional avulsa without progress in the TR',async()=>{
 const ts=(await import('typescript')).default;
 const React=(await import('react')).default;
 const {renderToStaticMarkup}=await import('react-dom/server');
 const {createRequire}=await import('node:module');
 const require=createRequire(import.meta.url),module={exports:{}};
 const js=ts.transpileModule(readFileSync('features/receipt-pilot/InvoiceReceiptCard.tsx','utf8'),{fileName:'InvoiceReceiptCard.tsx',compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
 new Function('require','module','exports',js)(id=>id.includes('invoiceIdentity')?{getInvoiceRecordKey:x=>x.id}:require(id),module,module.exports);
 const Card=module.exports.InvoiceReceiptCard;
 const info={invoiceId:'1',batchId:'b',termId:'t',synthetic:true,linksIssued:true,signed:3,totalMembers:4,pdfReady:false,govArchived:1,allSigned:false,allConfirmed:false,hasException:false,lastSignedAt:2,allDeclarations:false};
 const render=receipt=>renderToStaticMarkup(React.createElement(Card,{invoice,receipt,user:null,onNotify:()=>{}}));
 const termModule={exports:{}};
 const termJs=ts.transpileModule(readFileSync('components/TermoRecebimentoActions.tsx','utf8'),{fileName:'TermoRecebimentoActions.tsx',compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
 new Function('require','module','exports',termJs)(require,termModule,termModule.exports);
 const Term=termModule.exports.TermoRecebimentoActions;
 const legacy=renderToStaticMarkup(React.createElement(Term,{invoice,onAction:()=>{}}));
 assert.match(legacy,/Visualizar/);assert.match(legacy,/Baixar/);assert.match(legacy,/Gerar Termo/);
 assert.doesNotMatch(legacy,/Homologação completa|Aguardando assinaturas/);
 const avulsa=renderToStaticMarkup(React.createElement(Term,{invoice,onAction:()=>{},activeRemessa:true}));
 assert.match(avulsa,/Gerar termo avulso/);assert.match(avulsa,/sem alterar o termo registrado/);
 assert.doesNotMatch(avulsa,/Progresso da assinatura|assinaturas registradas/);
 const prepared=render({...info,linksIssued:false,signed:0,govArchived:0,lastSignedAt:0});assert.match(prepared,/Remessa preparada · links pendentes/);assert.match(prepared,/0\/4 assinaturas/);
 const partial=render(info);assert.match(partial,/3\/4 assinaturas/);assert.match(partial,/Aguardando assinaturas/);assert.match(partial,/próxima abertura atualiza/);assert.match(partial,/Baixar consolidado assinado/);assert.doesNotMatch(partial,/Gerar novamente|Mais ações/);
 const full=render({...info,signed:4,allSigned:true,allConfirmed:true,pdfReady:true});
 assert.match(full,/Homologação completa/);assert.match(full,/4\/4 assinaturas/);assert.match(full,/Não utilizar para liquidação\/SPED/);
 const returned=render({...info,hasException:true});assert.match(returned,/Atenção: ressalva ou devolução/);
});

test('actual avulsa renderer with active remessa never reserves a TR or mutates invoice; document is visibly marked',async()=>{
 const ts=(await import('typescript')).default;
 const {jsPDF}=await import('jspdf');
 const {autoTable}=await import('jspdf-autotable');
 const {createRequire}=await import('node:module');
 const require=createRequire(import.meta.url),mod={exports:{}};
 let writes=0,downloaded=0,labels=[];
 const original=readFileSync('features/relatorios/hooks/useDocumentActions.ts','utf8');
 const js=ts.transpileModule(original,{fileName:'useDocumentActions.ts',compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 function DraftPDF(options){const d=new jsPDF(options);const text=d.text.bind(d);d.text=(value,...args)=>{labels.push(Array.isArray(value)?value.join(' '):String(value));return text(value,...args);};d.save=filename=>{assert.match(filename,/^MINUTA_VIA_AVULSA_TR_NF_/);assert.ok(d.output('arraybuffer').byteLength>0);downloaded++;};return d;}
 const dependencies=id=>{
  if(id.includes('empenhoClasses'))return {classRequiresTermoRecebimento:()=>true};
  if(id.includes('firebaseSync'))return {ensureTermoRecebimentoAssignment:async()=>{writes++;throw Error('no writes in draft');}};
  if(id.includes('historicalInvoiceQueries'))return {loadHighestTermoNumero:async()=>{writes++;throw Error('no counter reservation');}};
  if(id.includes('invoiceIdentity'))return {getInvoiceRecordKey:i=>i.id};
  if(id.includes('pdfToolkit'))return {loadJsPdfWithAutoTable:async()=>({jsPDF:DraftPDF,autoTable})};
  if(id.includes('institutionalDocumentProfile'))return {resolveInstitutionalDocumentIdentity:()=>({organizationName:'Hospital fictício',organizationShortName:'HF',sectionName:'Aprovisionamento',documentHeaderLines:['MINISTÉRIO DA DEFESA','HOSPITAL FICTÍCIO']})};
  if(id.includes('receipt-pilot/client'))return {requestPilot:async(_u,body)=>{assert.equal(body.action,'invoice-lock-status');return {active:true};}};
  if(id.startsWith('.'))return {};
  return require(id);
 };
 new Function('require','module','exports',js)(dependencies,mod,mod.exports);
 const time=new Date(),month=time.getFullYear()+'-'+String(time.getMonth()+1).padStart(2,'0');
 const fixture={...invoice,items:invoice.items.map(i=>({...i,unitPrice:10})),termoNumero:undefined,termoEmissaoDate:undefined,registeredAt:'2026-12-22',supplier:'Fornecedor'};
 const ctx={user:{uid:'founder'},receiptPilotEnabled:true,invoices:[fixture],setInvoices:()=>{writes++;},comissoes:[{mesReferencia:month,boletimNumero:1,boletimData:'2026-12-01',presidente:{nomeCompleto:'MEMBRO FICTÍCIO',postoGraduacao:'Sgt'},auxiliares:[]}],empenhos:[ne],empenhoClasses:[],showToast:()=>{},formatDateOnly:x=>x||''};
 await mod.exports.useDocumentActions(ctx).handleTermoRecebimentoAction(fixture,'draft-generate');
 assert.equal(writes,0);assert.equal(downloaded,1);
 assert.ok(labels.some(t=>t.includes('MINUTA PARA CONFERÊNCIA')));
 assert.ok(labels.some(t=>t.includes('VIA AVULSA — SEM EFEITO DE RECEBIMENTO')));
 assert.ok(labels.every(t=>!t.includes('[ X ]')));
 // A stale UI asking for ordinary generation is safely downgraded to avulsa.
 await mod.exports.useDocumentActions(ctx).handleTermoRecebimentoAction(fixture,'generate');
 assert.equal(writes,0);assert.equal(downloaded,2);
});
