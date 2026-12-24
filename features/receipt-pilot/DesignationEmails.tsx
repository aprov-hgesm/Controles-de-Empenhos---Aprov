'use client';
import {useEffect,useState} from 'react';
import type {User} from 'firebase/auth';
import type {Comissao} from '@/lib/types';
import {Mail, Pencil, Save, Loader2, RefreshCw, CheckCircle2, AlertCircle, X} from 'lucide-react';
import {requestPilot} from './client';
import {Badge,receiptButton as primary,receiptSecondary as secondary,receiptField as field} from './ReceiptUi';
type Saved={revision:string;version:string|null;emails:string[];needsSave?:boolean};
export function DesignationEmails({user,commission,showToast}:{user:User;commission:Comissao;showToast:(message:string,type?:'success'|'error'|'info',durationMs?:number)=>void}){
 const members=[commission.presidente,...commission.auxiliares];
 const [saved,setSaved]=useState<Saved|null>(null),[draft,setDraft]=useState<string[]>([]),[busy,setBusy]=useState<'load'|'save'|null>(null),[editing,setEditing]=useState(false),[error,setError]=useState(''),[success,setSuccess]=useState('');
 const normalized=Array.from({length:members.length},(_,i)=>(draft[i]||'').trim().toLowerCase());
 const invalid=normalized.some(e=>e&&!/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(e)||e.length>254);
 const duplicate=new Set(normalized.filter(Boolean)).size!==normalized.filter(Boolean).length;
 const count=saved?.needsSave?0:saved?.emails.filter(Boolean).length;
 function loadResult(d:Saved){setSaved(d);setDraft(Array.from({length:members.length},(_,i)=>d.emails[i]||''));}
 // Only mounted cards (current or explicitly expanded) consult their accounts.
 // Read-only first load makes the status visible without entering edit mode.
 useEffect(()=>{
  let active=true;setBusy('load');
  void requestPilot(user,{action:'designation-emails',commissionId:commission.id},false,false,25000).then((d:Saved)=>{
   if(active){setSaved(d);setDraft(d.emails);}
  }).catch(e=>{if(active)setError(e instanceof Error?e.message:'Não foi possível consultar os e-mails.');})
   .finally(()=>{if(active)setBusy(null);});
  return()=>{active=false;};
 },[user,commission.id]);
 async function load(){setBusy('load');setError('');setSuccess('');setEditing(true);try{loadResult(await requestPilot(user,{action:'designation-emails',commissionId:commission.id},false,false,25000));}catch(e){const message=e instanceof Error?e.message:'Não foi possível consultar os e-mails.';setError(message);showToast(message,'error',5000);}finally{setBusy(null);}}
 function startEditing(){if(saved){setDraft(saved.emails);setEditing(true);setError('');setSuccess('');}else void load();}
 async function save(){if(!saved||invalid||duplicate||busy)return;setBusy('save');setError('');setSuccess('');try{
  const result=await requestPilot(user,{action:'designation-save',commissionId:commission.id,revision:saved.revision,version:saved.version,emails:normalized},false,false,40000);
  if(!result.saved)throw new Error('Gravação não confirmada. Atualize antes de tentar novamente.');
  loadResult(result);setEditing(false);setSuccess('E-mails salvos e confirmados. Nenhum convite foi enviado.');showToast('E-mails salvos e confirmados. Nenhum convite foi enviado.','success',5000);
 }catch(e){const message=e instanceof Error?e.message:'Não foi possível salvar os e-mails.';setError(message);showToast(message,'error',5000);}finally{setBusy(null);}}
 return <section className="rounded-xl border border-blue-100 bg-blue-50/40 p-3 space-y-3 sm:p-4">
  <div className="flex flex-wrap items-center justify-between gap-3"><div className="min-w-0"><h5 className="flex items-center gap-2 text-sm font-extrabold text-[#0b1c30]"><Mail size={17} className="text-[#00288e]"/> Composição e contas Google</h5><p className="mt-1 text-xs text-slate-600">E-mails individuais, opcionais no cadastro; necessários para emitir links de assinatura, inclusive em homologação.</p></div>
   {count!==undefined&&<Badge tone={count===members.length?'success':'pending'}>{count}/{members.length} cadastrados</Badge>}
   {!editing&&<button type="button" className={secondary+' cursor-pointer active:scale-[.98] transition-all'} disabled={!!busy} onClick={startEditing}><Pencil size={15}/> {saved?'Editar e-mails':'Consultar ou editar e-mails'}</button>}
  </div>
  {busy==='load'&&<p role="status" className="flex gap-2 text-sm text-slate-600"><Loader2 size={16} className="animate-spin"/> Consultando e-mails...</p>}
  {editing&&saved&&<div className="space-y-3">
    <p className="text-xs text-slate-600">Se alterar uma conta de uma homologação ativa, encerre a remessa e crie outra. Os links anteriores deixarão de funcionar para todos os membros dessa remessa.</p>
    {saved.needsSave&&<p className="text-xs font-semibold text-amber-800">Contas recuperadas da designação anterior para os membros mantidos. Confirme e salve nesta composição.</p>}
    <div className="grid gap-2 lg:grid-cols-2">{members.map((m,i)=><label className="block rounded-xl border border-slate-200 bg-white p-3 shadow-sm" key={i}><span className="block text-[10px] font-bold uppercase tracking-wider text-[#00288e]">{i===0?'Presidente':i+'º auxiliar'}</span><span className="block text-sm font-bold text-slate-800 break-words">{m.postoGraduacao} {m.nomeCompleto}</span><input aria-label={'E-mail Google de '+m.nomeCompleto} type="email" autoComplete="off" inputMode="email" spellCheck={false} disabled={!!busy} className={field+' mt-2'} placeholder="nome@gmail.com (opcional)" value={draft[i]||''} onChange={e=>{const v=e.target.value;setDraft(old=>Array.from({length:members.length},(_,j)=>j===i?v:old[j]||''));setSuccess('');}}/></label>)}</div>
    {invalid&&<p role="alert" className="text-xs font-semibold text-rose-700">Confira o formato dos e-mails preenchidos.</p>}
    {duplicate&&<p role="alert" className="text-xs font-semibold text-rose-700">Cada membro precisa de uma conta Google diferente.</p>}
    <div className="flex flex-wrap gap-2"><button type="button" disabled={!!busy||invalid||duplicate} className={primary+' cursor-pointer active:scale-[.98] disabled:cursor-not-allowed transition-all'} onClick={save}>{busy==='save'?<Loader2 size={16} className="animate-spin"/>:<Save size={16}/>} {busy==='save'?'Salvando...':'Salvar e-mails'}</button><button type="button" disabled={!!busy} className={secondary+' cursor-pointer'} onClick={()=>{setEditing(false);setDraft(saved.emails);setError('');}}><X size={15}/> Cancelar</button></div>
  </div>}
  {!editing&&<ul className="grid gap-2 sm:grid-cols-2">{members.map((m,i)=><li key={i} className={'flex min-w-0 items-start gap-3 rounded-xl border bg-white p-3 '+(i===0?'border-blue-200':'border-slate-200')}><span className={'grid h-8 w-8 shrink-0 place-items-center rounded-lg text-xs font-black '+(i===0?'bg-[#00288e] text-white':'bg-slate-100 text-slate-700')}>{i===0?'P':'A'+i}</span><div className="min-w-0 flex-1"><span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">{i===0?'Presidente':i+'º auxiliar'}</span><span className="block break-words text-sm font-semibold text-[#0b1c30]">{m.postoGraduacao} {m.nomeCompleto}</span><span className={'mt-1 block break-all text-xs '+(saved?.emails[i]?'text-slate-600':'text-amber-700')}>{busy==='load'?'Consultando e-mail...':saved?.needsSave?(saved.emails[i]||'Não cadastrado')+' · confirmar':saved?.emails[i]||'Não cadastrado'}</span></div></li>)}</ul>}
  {error&&<div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800"><AlertCircle size={16}/><span className="flex-1">{error}</span><button type="button" className={secondary+' cursor-pointer'} disabled={!!busy} onClick={load}><RefreshCw size={15}/> Atualizar</button></div>}
  {success&&<div role="status" className="flex gap-2 items-center text-sm font-semibold text-emerald-800"><CheckCircle2 size={17}/>{success}</div>}
 </section>;
}
