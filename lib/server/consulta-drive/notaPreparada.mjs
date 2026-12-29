// Only data, never executable instructions. This validates the *shape and math*
// of an upstream reading, not whether the source PDF says the same thing.
const plain = v => !!v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const keys = (v, allowed) => plain(v) && Object.keys(v).length === allowed.length && allowed.every(k => Object.hasOwn(v,k));
const match = (v,re) => typeof v === 'string' && re.test(v);
const d = /^\d{1,12}(?:\.\d{1,10})?$/;
const m = /^\d{1,12}\.\d{2}$/;
const scale = 10n ** 10n, productScale = scale ** 2n / 100n;
// Both operands are nonnegative fixed-point decimals scaled by 10^10.
// The fiscal amount is rounded once per original document line, in cents.
export function roundFiscalLineCents(quantity, price) {
 return (quantity * price + productScale / 2n) / productScale;
}
const scaled = s => {
 const [left,right=''] = s.split('.');
 return BigInt(left + right.padEnd(10,'0'));
};
const text = (v,n) => typeof v==='string' && v.length<=n && !!v.trim() && !/[\x00-\x1f\x7f]/.test(v);
const vendasRotineiras = new Set(['5101','5102','5401','5403','5405','6101','6102','6107','6108','6401','6403','6404']);
function motivoOperacao(operacao, itens) {
 if (!keys(operacao,['tipo','finalidade','natureza','cfops']) || !match(operacao.tipo,/^[01]$/) ||
     !match(operacao.finalidade,/^[1-4]$/) || !text(operacao.natureza,120) ||
     !Array.isArray(operacao.cfops) || operacao.cfops.length!==itens ||
     !operacao.cfops.every(cfop=>match(cfop,/^[1-7][0-9]{3}$/))) return 'Operação fiscal não identificada: conferir tipo, finalidade e CFOP de todas as linhas.';
 const natureza=operacao.natureza.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase();
 if (operacao.tipo!=='1' || operacao.finalidade!=='1' || /DEVOL|RETORNO|CANCEL|REMESSA|BONIF|COMPLEMENT|AJUSTE/.test(natureza) ||
     !(/\bVEND[A-Z]*\b/.test(natureza)) || !operacao.cfops.every(cfop=>vendasRotineiras.has(cfop))) {
  return 'Operação fiscal fora do cadastro automático de compras (entrada, devolução, remessa ou outra natureza): conferir o documento.';
 }
 return '';
}
export function validarNotaPreparada(v) {
 const base=['versao','emitente','destinatario','serie','numero','data','total','itens'];
 const v2=v?.versao===2;
 // National service invoices have no NF-e series or CFOP. The producer must
 // identify the document explicitly; NFSE is solely our internal namespace.
 const service=v2&&v.serie===''&&keys(v.operacao,['tipoDocumento','natureza','chaveAcesso'])&&v.operacao.tipoDocumento==='NFSE'&&text(v.operacao.natureza,120)&&match(v.operacao.chaveAcesso,/^\d{50}$/);
 if (!keys(v,v2?[...base,'operacao']:base) ||
     (!v2&&v.versao!==1) || !match(v.emitente,/^\d{14}$/) || !match(v.destinatario,/^\d{14}$/) ||
     (!service&&!match(v.serie,/^\d{1,3}$/)) || !match(v.numero,/^\d{1,9}$/) || !Number(v.numero) ||
     !match(v.data,/^20\d\d-\d\d-\d\d$/) || !Number.isFinite(Date.parse(v.data)) || new Date(v.data).toISOString().slice(0,10)!==v.data ||
     !match(v.total,m) || !Array.isArray(v.itens) || !v.itens.length || v.itens.length>100) {
  return {ok:false,motivo:'Ficha da NF incompleta ou em formato não reconhecido.'};
 }
 let sum=0n;
 const itens=[];
 for (const [i,x] of v.itens.entries()) {
  if (!keys(x,['description','unit','quantity','price','subtotal']) || !text(x.description,500) || !text(x.unit,24) ||
      !match(x.quantity,d) || !match(x.price,d) || !match(x.subtotal,m) || scaled(x.quantity)<=0n) {
   return {ok:false,motivo:'Linha '+(i+1)+' da ficha da NF está incompleta.'};
  }
  // Round half up to cents at line level, but never correct the declared subtotal silently.
  const centavos = roundFiscalLineCents(scaled(x.quantity),scaled(x.price));
  if (centavos*scale/100n!==scaled(x.subtotal)) {
   return {ok:false,motivo:'Quantidade × preço não confere com subtotal na linha '+(i+1)+'.'};
  }
  sum+=centavos;
  itens.push({description:x.description.trim(),unit:x.unit.trim(),quantity:x.quantity,price:x.price,subtotal:x.subtotal});
 }
 if (sum*scale/100n!==scaled(v.total) || sum===0n) return {ok:false,motivo:'Total da NF diverge da soma das linhas ou é zero. Verifique descontos, frete e demais ajustes.'};
 // Only the contractual financial-quantity convention is eligible for this
 // automatic service path. Other service allocations require human review.
 const motivo=service?(itens.length===1&&itens[0].unit.toUpperCase()==='SV'&&scaled(itens[0].price)===scale&&scaled(itens[0].quantity)===scaled(v.total)?'':'NFS-e: conferir medição, unidade e preço contratual de R$ 1,00.'):v2?motivoOperacao(v.operacao,itens.length):'';
 return {ok:true,metadata:{emitente:v.emitente,destinatario:v.destinatario,serie:service?'NFSE':v.serie,numero:v.numero,data:v.data,total:v.total,itens,
  reviewed:false,seriesVerified:false,operacaoLeitura:v2?(motivo?'revisar':service?'servico-indicado':'venda-indicada'):'nao-informada',warnings:motivo?[motivo]:[]} };
}

// Keep individually valid fields for review even when the entire fiscal sheet
// is rejected. These values are not reviewed and cannot authorize a receipt.
export function recuperarDadosNota(v){
 const safe=v&&typeof v==='object'?v:{};
 const metadata={itens:[],warnings:[]};
 for(const key of ['emitente','destinatario'])if(match(safe[key],/^\d{14}$/))metadata[key]=safe[key];
 if(match(safe.numero,/^\d{1,9}$/)&&Number(safe.numero))metadata.numero=safe.numero;
 if(match(safe.serie,/^\d{1,3}$/))metadata.serie=safe.serie;
 if(match(safe.data,/^20\d\d-\d\d-\d\d$/)&&Number.isFinite(Date.parse(safe.data))&&new Date(safe.data).toISOString().slice(0,10)===safe.data)metadata.data=safe.data;
 if(match(safe.total,m))metadata.total=safe.total;
 if(Array.isArray(safe.itens)&&safe.itens.length<=100)metadata.itens=safe.itens.filter(x=>keys(x,['description','unit','quantity','price','subtotal'])&&text(x.description,500)&&text(x.unit,24)&&match(x.quantity,d)&&match(x.price,d)&&match(x.subtotal,m)&&scaled(x.quantity)>0n&&roundFiscalLineCents(scaled(x.quantity),scaled(x.price))*scale/100n===scaled(x.subtotal)).map(x=>({...x}));
 return metadata;
}
