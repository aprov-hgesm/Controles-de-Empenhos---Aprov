import test from 'node:test';
import assert from 'node:assert/strict';
import {group,status,matches,decimal,dateLabel,keepDrafts} from '../features/consulta-drive/painel/presentation.ts';
const row={chave:'1'.repeat(44),numero:'123',emitente:'11111111000191',resultado:'multiplos',estado:'recebida',revisao:1,candidatos:[{empenho:'NE-A'}]};
test('busca, estados e próximo passo não afirmam cadastro',()=>{
  assert.equal(group(row),'acao'); assert.equal(group({...row,resultado:'unico'}),'conferencia');
  assert.equal(group({...row,estado:'rejeitada'}),'tratadas'); assert.equal(group({...row,justificativa:'análise'}),'acao'); assert.equal(group({...row,estado:'em conferência'}),'conferencia');
  for(const q of ['123','NE-a','11.111.111/0001-91',row.chave]) assert.ok(matches(row,q));
  assert.ok(!matches(row,'inexistente')); assert.match(status({...row,resultado:'unico'}).next,/bloqueado/);
});
test('valores decimais sem arredondamento e rascunhos só da mesma revisão',()=>{
  assert.equal(decimal('12345.1234567890',true),'R$ 12.345,123456789');
  assert.equal(decimal('2.0000'),'2'); assert.equal(decimal('2.5000000000',true),'R$ 2,50'); assert.equal(decimal('—',true),'Não informado');
  assert.equal(dateLabel('2026-01-01T01:00:00Z'),'31/12/2025');
  const drafts={[row.chave]:{revision:1,value:'análise'}};
  assert.deepEqual(keepDrafts(drafts,[row]),drafts); assert.deepEqual(keepDrafts(drafts,[{...row,revisao:2}]),{});
  assert.deepEqual(keepDrafts(drafts,[{...row,estado:'rejeitada'}]),{});
});

test('cadastro assistido: preços fracionários habilitam somente o total fiscal exato',async()=>{
 const {fiscalLineTotalCents,fiscalTotalMatches,fiscalCentsString,fiscalBalanceString}=await import('../lib/consulta-drive/fiscalMoney.mjs');
 const lines=[{quantity:'10',price:'1139.9999'},{quantity:'10',price:'1189.0000'},{quantity:'5',price:'1499.9999'},{quantity:'5',price:'789.9900'},{quantity:'10',price:'999.9000'}];
 const cents=fiscalLineTotalCents(lines);
 assert.equal(cents,4473895n);
 assert.equal(fiscalCentsString(cents),'44738.95');
 assert.equal(fiscalTotalMatches(cents,'44738.95'),true);
 assert.equal(fiscalTotalMatches(cents,'44738.94'),false);
 assert.equal(fiscalTotalMatches(cents,'44738.9501'),false);
 assert.equal(fiscalLineTotalCents([{quantity:'1.0000000001',price:'0.005'}]),1n);
 assert.equal(fiscalLineTotalCents([{quantity:'1',price:'0.005'},{quantity:'1',price:'0.005'}]),2n);
 assert.equal(fiscalLineTotalCents([{quantity:'1e2',price:'1'}]),null);
 assert.equal(fiscalBalanceString('0.3','0.1'),'0.2');
 assert.equal(fiscalBalanceString('0.1','0.3'),'');

 // Render the actual React entry point (synthetic data; no network or database).
 const {registerHooks}=await import('node:module');
 const {existsSync,readFileSync}=await import('node:fs');
 const {fileURLToPath}=await import('node:url');
 const ts=(await import('typescript')).default;
 const {createElement}=await import('react');
 const {renderToStaticMarkup}=await import('react-dom/server');
 const hooks=registerHooks({
  resolve(id,ctx,next){if(id.startsWith('.')&&ctx.parentURL?.startsWith('file:')){
   const u=new URL(id,ctx.parentURL);if(!/\.(?:ts|tsx|mjs|js|json)$/.test(u.pathname)&&existsSync(fileURLToPath(u)+'.ts'))return next(u.href+'.ts',ctx);
  }return next(id,ctx);},
  load(url,ctx,next){if(url.endsWith('/AssistedInvoiceForm.tsx'))return {format:'module',shortCircuit:true,source:ts.transpileModule(readFileSync(fileURLToPath(url),'utf8'),{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText};return next(url,ctx);}
 });
 try{
  const {AssistedInvoiceForm}=await import('../features/consulta-drive/painel/AssistedInvoiceForm.tsx');
  const ne={id:'2026NE999',supplier:'Fornecedor fictício',revision:1,items:lines.map((l,i)=>({id:String(i),name:'Item '+i,unit:'UN',price:l.price,balance:l.quantity}))};
  const data={numero:'1',emissao:'2026-01-01',emitente:'11111111000191',correcao:{serie:'1'},danfe:true,total:'44738.95',neInformada:ne.id,conflitos:[],empenhosRevisao:[ne],itens:lines.map(l=>({descricao:'Item',unidade:'UN',quantidade:l.quantity,preco:l.price})),candidatos:lines.map((l,i)=>({empenho:ne.id,linha:i+1,item:String(i),situacao:'compativel'}))};
  const render=(r,busy=false)=>renderToStaticMarkup(createElement(AssistedInvoiceForm,{row:r,busy,onSave(){},onView(){},onDownload(){},onReject(){}}));
  const submit=r=>r.match(/<button type="submit"[^>]*>/)?.[0];
  assert.ok(submit(render(data)));
  assert.doesNotMatch(submit(render(data)),/\sdisabled=""/);
  assert.match(render(data),/R\$ 44\.738,95/);
  assert.match(submit(render({...data,total:'44738.94'})),/\sdisabled=""/);
  assert.match(submit(render({...data,empenhosRevisao:[{...ne,items:ne.items.map((i,n)=>n===0?{...i,balance:'9'}:i)}]})),/\sdisabled=""/);
  assert.match(submit(render(data,true)),/\sdisabled=""/);
 }finally{hooks.deregister();}
});
