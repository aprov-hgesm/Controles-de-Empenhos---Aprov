import type {Empenho} from '../types';
import type {LinhaFiscal} from './conciliacao';
const norm=(v:unknown)=>String(v??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toUpperCase();
export function previewSuggestions(lines:readonly LinhaFiscal[],cnpj:string,empenhos:readonly Empenho[]){
 const digits=(v:unknown)=>String(v??'').replace(/\D/g,'');
 if(!/^\d{14}$/.test(digits(cnpj))||!lines.length)return [];
 return empenhos.filter(ne=>digits(ne.supplierCnpj)===digits(cnpj)&&ne.status!=='Encerrado').flatMap(ne=>{
  const used=new Set<string>();const matches=lines.map((line,index)=>{
   const options=(ne.items||[]).filter(i=>norm(i.unit)===norm(line.unidade)&&Number(i.unitPrice)===Number(line.precoUnitario)&&Number.isFinite(Number(line.quantidade))&&Number(line.quantidade)>0&&Number(i.quantity)-Number(i.received)>=Number(line.quantidade));
   if(options.length!==1||used.has(options[0].id))return null;
   const i=options[0];used.add(i.id);return {empenho:ne.id,item:i.id,linha:index+1,unidade:i.unit,saldo:String(Number(i.quantity)-Number(i.received)),preco:String(i.unitPrice),motivo:'Sugestão por CNPJ, unidade, preço e saldo; conferir descrição: '+i.name,situacao:'revisao',revisao:ne.revision??0};
  });
  return matches.every(x=>x!==null)?matches.flatMap(x=>x?[x]:[]):[];
 });
}
