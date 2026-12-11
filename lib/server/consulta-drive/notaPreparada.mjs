// Only data, never executable instructions. This validates the *shape and math*
// of an upstream reading, not whether the source PDF says the same thing.
const plain = v => !!v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const keys = (v, allowed) => plain(v) && Object.keys(v).length === allowed.length && allowed.every(k => Object.hasOwn(v,k));
const match = (v,re) => typeof v === 'string' && re.test(v);
const d = /^\d{1,12}(?:\.\d{1,10})?$/;
const m = /^\d{1,12}\.\d{2}$/;
const scale = 10n ** 10n, productScale = scale ** 2n / 100n;
const scaled = s => {
 const [left,right=''] = s.split('.');
 return BigInt(left + right.padEnd(10,'0'));
};
const text = (v,n) => typeof v==='string' && v.length<=n && !!v.trim() && !/[\x00-\x1f\x7f]/.test(v);
export function validarNotaPreparada(v) {
 if (!keys(v,['versao','emitente','destinatario','serie','numero','data','total','itens']) ||
     v.versao!==1 || !match(v.emitente,/^\d{14}$/) || !match(v.destinatario,/^\d{14}$/) ||
     !match(v.serie,/^\d{1,3}$/) || !match(v.numero,/^\d{1,9}$/) || !Number(v.numero) ||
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
  const centavos = (scaled(x.quantity)*scaled(x.price) + productScale/2n)/productScale;
  if (centavos*scale/100n!==scaled(x.subtotal)) {
   return {ok:false,motivo:'Quantidade × preço não confere com subtotal na linha '+(i+1)+'.'};
  }
  sum+=centavos;
  itens.push({description:x.description.trim(),unit:x.unit.trim(),quantity:x.quantity,price:x.price,subtotal:x.subtotal});
 }
 if (sum*scale/100n!==scaled(v.total) || sum===0n) return {ok:false,motivo:'Total da NF diverge da soma das linhas ou é zero. Verifique descontos, frete e demais ajustes.'};
 return {ok:true,metadata:{emitente:v.emitente,destinatario:v.destinatario,serie:v.serie,numero:v.numero,data:v.data,total:v.total,itens,
  reviewed:false,seriesVerified:false,warnings:[]} };
}
