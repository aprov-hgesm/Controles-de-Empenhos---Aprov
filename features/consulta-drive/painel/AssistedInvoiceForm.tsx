'use client';
import {useState} from 'react';
import {CheckCircle2,Download,Eye,FileText,Loader2} from 'lucide-react';
import type {Pending,ReviewCommitment} from './service';
import {decimal,dateLabel} from './presentation';
import {parseFiscalDecimal,fiscalLineTotalCents,fiscalTotalMatches,fiscalCentsString,fiscalDecimalString} from '../../../lib/consulta-drive/fiscalMoney.mjs';
type Quantity={itemId:string;quantity:string};
const field='min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold';
const card='rounded-2xl border border-gray-100 bg-white p-4 shadow-sm';
const action='inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-[#00288e] disabled:opacity-50';
function suggestions(row:Pending,ne?:ReviewCommitment){
 const result:Record<string,string>={};
 if(!ne)return result;
 for(const c of row.candidatos.filter(c=>c.empenho===ne.id&&c.linha&&c.situacao==='compativel')){
  const line=row.itens[c.linha!-1];
  if(line&&ne.items.some(i=>i.id===c.item)){const previous=parseFiscalDecimal(result[c.item]||'0'),amount=parseFiscalDecimal(line.quantidade);if(previous!==null&&amount!==null)result[c.item]=fiscalDecimalString(previous+amount);}
 }
 return result;
}
export function AssistedInvoiceForm({row,busy,onSave,onView,onDownload,onReject}:{row:Pending;busy:boolean;onSave:(ne:string,revision:number,quantities:Quantity[])=>void;onView:()=>void;onDownload:()=>void;onReject:()=>void}){
 const options=row.empenhosRevisao||[];
 const normalize=(v:string)=>v.toUpperCase().replace(/NE0+/,'NE');
 const suggested=options.find(e=>row.neInformada?.split(',').some(n=>normalize(n.trim())===normalize(e.id)))||options.find(e=>row.candidatos.some(c=>c.empenho===e.id&&c.situacao==='compativel'))||(options.length===1?options[0]:undefined);
 const [selected,setSelected]=useState(suggested?.id||'');
 const [qty,setQty]=useState<Record<string,string>>(()=>suggestions(row,suggested));
 const ne=options.find(e=>e.id===selected);
 const lines=(ne?.items||[]).filter(i=>(parseFiscalDecimal(qty[i.id]||'0')??BigInt(0))>BigInt(0)).map(i=>({itemId:i.id,quantity:qty[i.id]}));
 const total=fiscalLineTotalCents((ne?.items||[]).map(i=>({quantity:qty[i.id]||'0',price:i.price})));
 const invalid=(ne?.items||[]).some(i=>{const value=parseFiscalDecimal(qty[i.id]||'0'),balance=parseFiscalDecimal(i.balance);return value===null||balance===null||value>balance;});
 const complete=!!ne&&!!row.emitente&&!!row.emissao&&!!row.correcao?.serie&&row.danfe&&lines.length>0&&!invalid&&fiscalTotalMatches(total,row.total);
 return <form className="space-y-3" onSubmit={e=>{e.preventDefault();if(complete&&!busy&&ne)onSave(ne.id,ne.revision,lines);}}>
  <section className={card}>
   <h3 className="flex items-center gap-2 text-base font-black text-[#0b1c30]"><FileText size={18}/> Cadastrar Nota Fiscal</h3>
   <div className="mt-3 grid gap-3 sm:grid-cols-2"><label className="text-xs font-bold text-slate-600">Número da NF<input className={field+' mt-1 bg-slate-50'} readOnly value={row.numero}/></label><label className="text-xs font-bold text-slate-600">Data de emissão<input className={field+' mt-1 bg-slate-50'} readOnly value={dateLabel(row.emissao)}/></label></div>
   <label className="mt-3 block text-xs font-bold text-slate-600">Empenho<select className={field+' mt-1'} disabled={busy} required value={selected} onChange={e=>{setSelected(e.target.value);setQty(suggestions(row,options.find(n=>n.id===e.target.value)));}}><option value="">Selecione o empenho</option>{options.map(n=><option key={n.id} value={n.id}>{n.id} — {n.supplier}</option>)}</select></label>
   {(!row.emitente||!row.emissao||!row.correcao?.serie||!row.total)&&<p className="mt-2 text-xs text-amber-900">Complete os dados em Corrigir dados do pré-cadastro antes de cadastrar.</p>}
   {row.neInformada&&<p className="mt-2 text-xs text-slate-600">NE indicada na NF: {row.neInformada}</p>}
   {row.conflitos[0]&&<p className="mt-3 rounded-lg bg-amber-50 p-2 text-xs font-medium text-amber-900">{row.conflitos[0]}</p>}
  </section>
  <section className={card}>
   <h3 className="text-sm font-black text-[#0b1c30]">Itens do empenho</h3>
   <p className="mt-1 text-xs text-slate-600">Informe as quantidades conforme o empenho. O total deve conferir com a NF.</p>
   {!ne&&<p className="mt-3 text-sm text-slate-500">Selecione um empenho vigente do fornecedor.</p>}
   {ne?.items.map(i=><div key={i.id} className="mt-3 rounded-xl border border-slate-200 p-3"><p className="text-sm font-bold text-[#0b1c30]">{i.name}</p><p className="mt-1 text-xs text-slate-600">Saldo: {decimal(i.balance)} {i.unit} · {decimal(i.price,true)}/{i.unit}</p><label className="mt-2 block text-xs font-bold text-slate-600">Quantidade da NF<input className={field+' mt-1'} aria-label={'Quantidade '+i.name} inputMode="decimal" disabled={busy} value={qty[i.id]||''} placeholder="0" onChange={e=>setQty(v=>({...v,[i.id]:e.target.value.replace(',','.')}))}/></label></div>)}
   <details className="mt-3 text-xs text-slate-600"><summary className="cursor-pointer font-bold text-[#00288e]">Itens identificados no PDF</summary>{row.itens.map((i,n)=><p key={n} className="mt-2">{i.descricao} · {decimal(i.quantidade)} {i.unidade} · {decimal(i.preco,true)}</p>)}</details>
   <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-3"><div><p className="text-xs text-slate-600">Total da NF</p><p className="font-black">{decimal(row.total,true)}</p></div><div><p className="text-xs text-slate-600">Total informado</p><p className={'font-black '+(complete?'text-emerald-700':'text-[#0b1c30]')}>{total===null?'Não informado':decimal(fiscalCentsString(total),true)}</p></div></div>
   {ne&&lines.length>0&&!invalid&&total!==null&&!fiscalTotalMatches(total,row.total)&&<p className="mt-2 text-xs font-semibold text-amber-900">A soma dos subtotais em centavos não coincide com o total da NF.</p>}
  </section>
  <section className={card}>
   <h3 className="flex items-center gap-2 text-sm font-black text-[#0b1c30]">{row.danfe?<CheckCircle2 size={17} className="text-emerald-700"/>:<FileText size={17}/>} Documento — Nota Fiscal</h3>
   <p className="mt-1 text-xs text-slate-600">{row.danfe?'PDF já anexado ao pré-cadastro.':'PDF indisponível.'}</p>
   {row.danfe&&<div className="mt-3 flex flex-wrap gap-2"><button type="button" className={action} disabled={busy} onClick={onView}><Eye size={15}/> Visualizar</button><button type="button" className={action} disabled={busy} onClick={onDownload}><Download size={15}/> Baixar PDF</button></div>}
  </section>
  <button type="submit" disabled={busy||!complete} className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-3 text-sm font-black text-white disabled:opacity-50">{busy?<Loader2 size={17} className="animate-spin"/>:<CheckCircle2 size={17}/>} Cadastrar NF</button>
  <button type="button" className="w-full py-2 text-xs font-bold text-rose-700" disabled={busy} onClick={onReject}>Rejeitar pendência</button>
 </form>;
}
