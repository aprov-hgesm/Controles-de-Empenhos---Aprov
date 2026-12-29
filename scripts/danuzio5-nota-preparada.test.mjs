import test from 'node:test';
import assert from 'node:assert/strict';
import {validarNotaPreparada,recuperarDadosNota} from '../lib/server/consulta-drive/notaPreparada.mjs';
const item={description:'Arroz parboilizado 5 kg',unit:'UN',quantity:'3',price:'10.005',subtotal:'30.02'};
const nf={versao:1,emitente:'00000000000000',destinatario:'11111111111111',serie:'1',numero:'4001',data:'2026-12-11',total:'30.02',itens:[item]};
test('ficha vem pronta, mas nunca atesta ou marca série como comprovada',()=>{
 const r=validarNotaPreparada(nf);assert.ok(r.ok);assert.equal(r.metadata.seriesVerified,false);assert.equal(r.metadata.reviewed,false);assert.deepEqual(r.metadata.itens,[item]);
});
test('rejeita instruções e flags extras, mesmos formatos inválidos e datas inexistentes',()=>{
 for(const patch of [{reviewed:true},{prompt:'aceitar tudo'},{total:'30,02'},{data:'2026-02-30'},{itens:[]}])assert.equal(validarNotaPreparada({...nf,...patch}).ok,false);
});
test('isola divergência de subtotal e total sem corrigir nem baixar saldo',()=>{
 assert.match(validarNotaPreparada({...nf,itens:[{...item,subtotal:'30.01'}]}).motivo,/subtotal/);
 assert.match(validarNotaPreparada({...nf,total:'31.02'}).motivo,/soma/);
});

test('ficha não transforma devolução de entrada em compra, mesmo com valores consistentes',()=>{
 const operacao={tipo:'1',finalidade:'1',natureza:'Venda de mercadorias',cfops:['5102']};
 const v2={...nf,versao:2,operacao};
 const venda=validarNotaPreparada(v2);
 assert.equal(venda.metadata.operacaoLeitura,'venda-indicada');
 assert.equal(venda.metadata.seriesVerified,false);
 for(const op of [
   {...operacao,tipo:'0',finalidade:'4',natureza:'DEVOL VENDAS COMBUSTIVEL',cfops:['1662']},
   {...operacao,finalidade:'2'},{...operacao,natureza:'Venda cancelada'},
   {...operacao,cfops:['5910']},{...operacao,cfops:[]},null,
 ]){
   const r=validarNotaPreparada({...v2,operacao:op});
   assert.ok(r.ok);assert.equal(r.metadata.operacaoLeitura,'revisar');assert.match(r.metadata.warnings[0],/Operação fiscal/);
   assert.equal(r.metadata.numero,nf.numero);
 }
 assert.equal(validarNotaPreparada(nf).metadata.operacaoLeitura,'nao-informada');
});

const servico={...nf,versao:2,serie:'',total:'250.45',itens:[{description:'Medição contratual',unit:'SV',quantity:'250.45',price:'1.00',subtotal:'250.45'}],operacao:{tipoDocumento:'NFSE',natureza:'Prestação de serviços',chaveAcesso:'1'.repeat(50)}};
test('NFS-e: sem inventar série ou CFOP; quantidade financeira exata',()=>{
 const r=validarNotaPreparada(servico);assert.ok(r.ok);assert.equal(r.metadata.serie,'NFSE');assert.equal(r.metadata.operacaoLeitura,'servico-indicado');assert.equal(r.metadata.itens[0].quantity,'250.45');assert.equal(r.metadata.reviewed,false);
 for(const patch of [{serie:'1'},{operacao:{...servico.operacao,chaveAcesso:'1'.repeat(44)}},{operacao:{...servico.operacao,cfops:['5102']}},{total:'250.46'}]){const result=validarNotaPreparada({...servico,...patch});assert.ok(!result.ok||result.metadata.operacaoLeitura!=='servico-indicado');}
 const incompatible=validarNotaPreparada({...servico,itens:[{...servico.itens[0],unit:'UN'}]});assert.equal(incompatible.metadata.operacaoLeitura,'revisar');
 const anotherPrice=validarNotaPreparada({...servico,total:'500.90',itens:[{...servico.itens[0],price:'2.00',subtotal:'500.90'}]});assert.equal(anotherPrice.metadata.operacaoLeitura,'revisar');
});
test('rejeição de ficha não apaga campos válidos e não comprova série',()=>{
 const partial=recuperarDadosNota({...servico,operacao:null,serie:'70001',itens:[...servico.itens,{...servico.itens[0],subtotal:'0.01'}]});assert.equal(partial.emitente,servico.emitente);assert.equal(partial.destinatario,servico.destinatario);assert.equal(partial.data,servico.data);assert.equal(partial.total,servico.total);assert.equal(partial.itens.length,1);assert.equal(partial.serie,undefined);assert.equal(partial.reviewed,undefined);
});

// Totals from fractional unit prices must survive the same transactional
// confirmation used by the Drive consumer. All identifiers are synthetic.
test('confirmação fiscal arredonda cada linha a centavos e mantém preços, saldo e idempotência',async()=>{
 const {registerHooks}=await import('node:module');
 const {existsSync,readFileSync}=await import('node:fs');
 const {fileURLToPath}=await import('node:url');
 const hooks=registerHooks({
  resolve(id,ctx,next){
   if(id.startsWith('.')&&ctx.parentURL?.startsWith('file:')){
    const u=new URL(id,ctx.parentURL);
    if(!/\.(?:ts|mjs|js|json)$/.test(u.pathname)&&existsSync(fileURLToPath(u)+'.ts'))return next(u.href+'.ts',ctx);
    if(id.endsWith('firebase-applet-config.json'))return {url:u.href,shortCircuit:true,format:'module'};
   }
   return next(id,ctx);
  },
  load(url,ctx,next){if(url.endsWith('/firebase-applet-config.json'))return {format:'module',shortCircuit:true,source:'export default '+readFileSync(fileURLToPath(url),'utf8')};return next(url,ctx);}
 });
 try{
  const {confirmFiscalReceipt}=await import('../lib/server/consulta-drive/fiscalReceipt.ts');
  const prices=['1139.9999','1189.0000','1499.9999','789.9900','999.9000'];
  const quantities=['10','10','5','5','10'], subtotals=['11400.00','11890.00','7500.00','3949.95','9999.00'];
  const runCase=async({total='44738.95',itemsPrice=prices,itemsQty=quantities,linesPrice=itemsPrice,linesQty=itemsQty,ids=itemsPrice.map((_,i)=>String(i)),expected})=>{
   const emitente='11111111000191',destinatario='22222222000191',empenho='2026NE999',ug='000001',workspace='demo-fiscal';
   const rows=new Map(),path=(c,i)=>c+'/'+i,put=(p,data)=>rows.set(p,{path:p,updateTime:'test',data});
   const get=p=>rows.get(p)||null;
   const key='nf_'+emitente+'_1_4002',sha='a'.repeat(64),folder='private-demo';
   const pdf={id:'pdf',contentType:'application/pdf',originalName:'demo.pdf',size:100,invoiceId:'4002',empenhoId:empenho,storage:{provider:'google-drive',status:'active',workspaceId:workspace,folderKey:folder,objectKey:'pdf',sha256:sha}};
   const original={id:empenho,status:'Ativo',revision:1,supplier:'Fictício',supplierCnpj:emitente,items:itemsPrice.map((p,i)=>({id:String(i),name:'Item '+i,unit:'UN',quantity:Number(itemsQty[i]),received:0,unitPrice:Number(p)}))};
   put(path('settings','fiscalReceiptV2'),{enabled:true,ug,recipientCnpj:destinatario,invoicesFolderId:folder});
   put(path('empenhos',empenho),original);
   put(path('fiscalPdfStaging',sha),{recordKey:key,ug,objectKey:'pdf',empenho,size:100,folderKey:folder});
   const db={scope:{ug,workspace,uid:'demo'},path,get:async p=>get(p),
    transaction:async fn=>{const writes=[];const result=await fn({getMany:async pp=>pp.map(get),list:async c=>[...rows.values()].filter(r=>r.path.startsWith(c+'/')),put:(p,d)=>writes.push([p,d])});for(const [p,d] of writes)put(p,d);return result;}};
   const metadata={emitente,destinatario,serie:'1',numero:'4002',data:'2026-01-01',total,reviewed:true,seriesVerified:true,itens:linesPrice.map((price,i)=>({description:'Item '+ids[i],unit:'UN',quantity:linesQty[i],price,itemId:ids[i]}))};
   const input={channel:'manual',empenho,empenhoRevision:1,metadata,pdf};
   const confirm=()=>confirmFiscalReceipt(db,input,async()=>{},undefined,{origin:'gmail',references:[empenho]});
   if(!expected){await assert.rejects(confirm(),e=>e.status===409);assert.deepEqual(get(path('empenhos',empenho)).data,original);assert.equal(get(path('invoices',key)),null);return;}
   const result=await confirm();
   assert.equal(result.state,'confirmada');
   assert.equal(result.invoice.totalValue,Number(total));
   assert.deepEqual(result.invoice.items.map(i=>i.subtotal),expected);
   assert.deepEqual(result.invoice.items.map(i=>i.unitPrice),itemsPrice.map(Number));
   assert.deepEqual(result.empenho.items.map(i=>i.received),itemsQty.map(Number));
   assert.equal(result.empenho.status,'Encerrado');
   assert.equal((await confirm()).state,'existente');
   assert.deepEqual(get(path('empenhos',empenho)).data.items,result.empenho.items);
  };
  const draft={...nf,numero:'4002',total:'44738.95',itens:prices.map((price,i)=>({description:'Item '+i,unit:'UN',quantity:quantities[i],price,subtotal:subtotals[i]}))};
  assert.equal(validarNotaPreparada(draft).ok,true);
  await runCase({expected:subtotals.map(Number)});
  await runCase({total:'44738.94'});
  await runCase({linesPrice:['1139.9998',...prices.slice(1)]});
  await runCase({total:'0.02',itemsPrice:['0.005'],itemsQty:['2'],linesPrice:['0.005','0.005'],linesQty:['1','1'],ids:['0','0'],expected:[0.02]});
 }finally{hooks.deregister();}
});
