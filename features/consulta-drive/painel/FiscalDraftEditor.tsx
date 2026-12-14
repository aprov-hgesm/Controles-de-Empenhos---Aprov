'use client';
import React,{useState} from 'react';
import type {FiscalDraft} from './service';
const fields=[['emitente','CNPJ do emitente'],['destinatario','CNPJ do destinatário'],['serie','Série NF-e / tipo NFS-e'],['numero','Número da NF'],['data','Data de emissão'],['total','Valor total']] as const;
const lineFields=[['description','Descrição'],['unit','Unidade'],['quantity','Quantidade'],['price','Preço unitário']] as const;
const empty=()=>({description:'',unit:'',quantity:'',price:''});
const input='mt-1 min-h-11 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm';
export function FiscalDraftEditor({draft,busy,save}:{draft:FiscalDraft;busy:boolean;save:(value:FiscalDraft&{reviewed:true;seriesVerified:true},motivo:string)=>void}){
 const [value,setValue]=useState<FiscalDraft>(draft),[checked,setChecked]=useState(false);
 return <details open={!draft.emitente||!draft.data||!draft.serie||!draft.total||!draft.itens.length?true:undefined} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
  <summary className="cursor-pointer font-extrabold">Corrigir dados do pré-cadastro</summary>
  <p className="mt-2 text-sm text-slate-600">Compare com o PDF original acima. Salvar correções não cadastra a nota nem baixa o saldo.</p>
  <form className="mt-3 space-y-3" onSubmit={e=>{e.preventDefault();if(checked&&!busy)save({...value,reviewed:true,seriesVerified:true},'Dados conferidos pelo usuário.');}}>
   <div className="grid gap-3 sm:grid-cols-2">{fields.map(([key,label])=><label className="text-sm font-bold" key={key}>{label}<input className={input} required disabled={busy} type={key==='data'?'date':'text'} value={value[key]} onChange={e=>{setValue(v=>({...v,[key]:e.target.value}));setChecked(false);}}/></label>)}</div>
   <button type="button" className="min-h-11 rounded-lg border px-3 text-sm font-bold" disabled={busy||value.serie==='NFSE'} onClick={()=>{setValue(v=>({...v,serie:'NFSE'}));setChecked(false);}}>Identificar como NFS-e (sem série NF-e)</button>
   {value.itens.map((line,index)=><fieldset key={index} className="rounded-xl border border-slate-200 p-3"><legend className="px-1 text-sm font-bold">Item {index+1}</legend><div className="grid gap-3 sm:grid-cols-2">{lineFields.map(([key,label])=><label className="text-sm" key={key}>{label}<input className={input} required disabled={busy} value={line[key]} onChange={e=>{const next=e.target.value;setValue(v=>({...v,itens:v.itens.map((i,n)=>n===index?{...i,[key]:next}:i)}));setChecked(false);}}/></label>)}</div><button type="button" className="mt-2 min-h-10 text-sm text-rose-800 underline" disabled={busy} onClick={()=>{setValue(v=>({...v,itens:v.itens.filter((_,n)=>n!==index)}));setChecked(false);}}>Remover item</button></fieldset>)}
   <button type="button" className="min-h-11 rounded-lg border px-3 text-sm font-bold" disabled={busy||value.itens.length>=100} onClick={()=>{setValue(v=>({...v,itens:[...v.itens,empty()]}));setChecked(false);}}>Adicionar item</button>
   <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={checked} disabled={busy} onChange={e=>setChecked(e.target.checked)}/> Conferi todos os dados e o tipo de documento ou série no PDF original.</label>
   <button type="submit" className="min-h-11 w-full rounded-xl bg-[#00288e] px-4 py-2 text-sm font-bold text-white disabled:opacity-50" disabled={busy||!checked||!value.itens.length}>Salvar correções</button>
  </form>
 </details>;
}
