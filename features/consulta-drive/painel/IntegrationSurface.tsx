'use client';
import type {User} from 'firebase/auth';
import {FileText,ShieldCheck,ArrowUpRight} from 'lucide-react';
import {auth} from '@/lib/firebase';
import {getWorkspaceDriveRuntime} from '@/lib/workspaceDriveRuntime';
import {D4Connection} from './D4Connection';
import {FounderQueue,PanelError} from './FounderQueue';
import {EmprovexBorderBeam} from '@/components/visual/EmprovexBorderBeam';
export function IntegrationSurface({user,embedded=true}:{user:User;embedded?:boolean}){
 return <section data-testid="chatgpt-integration-surface" className="min-w-0 space-y-5">
  {embedded&&<EmprovexBorderBeam theme="light" variant="focus" intensity="low" borderRadius={16} testId="chatgpt-integration-beam">
   <header className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white p-4 shadow-sm sm:p-5">
    <div className="flex min-w-0 items-center gap-3"><span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#00288e] text-white"><FileText size={21} aria-hidden/></span><div><p className="text-[10px] font-black uppercase tracking-[.16em] text-slate-500">EMPROVEX · Integração documental</p><h1 className="font-montserrat text-xl font-black text-[#0b1c30] sm:text-2xl">Integração ChatGPT</h1><p className="mt-1 text-sm text-slate-600">Conferência de NF-e e documentos do Drive</p></div></div>
    <span className="inline-flex items-center gap-2 rounded-xl bg-slate-100 px-3 py-2 text-xs font-bold text-slate-700"><ShieldCheck size={16}/> Conta fundadora</span>
   </header>
  </EmprovexBorderBeam>}
  <D4Connection key={'d4-'+user.uid} user={user}/>
  <FiscalExceptionQueue user={user} exceptionsOnly={false}/>
  <section className="rounded-2xl border border-gray-100 bg-white p-4 shadow-sm"><h2 className="text-sm font-black text-[#0b1c30]">Consulta documental</h2><p className="mt-1 text-sm text-slate-600">Os originais das notas e dos empenhos cadastrados continuam disponíveis nas áreas oficiais. A consulta automática será liberada após o teste da conexão.</p><div className="mt-3 flex flex-wrap gap-2"><a href="/central-empenhos?tab=nova_nf" className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-slate-200 px-3 text-sm font-bold text-[#00288e]">Notas Fiscais <ArrowUpRight size={14}/></a><a href="/central-empenhos?tab=empenhos" className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-slate-200 px-3 text-sm font-bold text-[#00288e]">Empenhos <ArrowUpRight size={14}/></a></div></section>
 </section>;
}

export function FiscalExceptionQueue({user,exceptionsOnly=true}:{user:User;exceptionsOnly?:boolean}){
 return <FounderQueue key={user.uid} exceptionsOnly={exceptionsOnly} request={async(suffix='',body)=>{
    if(auth.currentUser!==user)throw new PanelError(401,'Sessão alterada.');
    const token=await user.getIdToken();
    if(auth.currentUser!==user)throw new PanelError(401,'Sessão alterada.');
    const response=await fetch('/api/admin/consulta-drive'+suffix,{method:body?'POST':'GET',cache:'no-store',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...(getWorkspaceDriveRuntime()?{'X-Emprovex-Drive-Token':getWorkspaceDriveRuntime()!.session.accessToken}:{})},body:body?JSON.stringify(body):undefined});
    if(auth.currentUser!==user)throw new PanelError(401,'Sessão alterada.');
    if(!response.ok){const result=await response.json().catch(()=>null);throw new PanelError(response.status,result?.erro||'Não foi possível consultar a fila.');}
    return response;
  }}/>;
}
