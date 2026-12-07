'use client';
import {useCallback,useEffect,useState} from 'react';
import type {User} from 'firebase/auth';
import {Cloud,RefreshCw,ShieldCheck} from 'lucide-react';
import {HGESM_SECTOR_EMAIL} from '@/lib/hgesmWorkspace';
import {auth} from '@/lib/firebase';
type Status={available:boolean;serviceMode?:boolean;connected?:boolean;authorized?:boolean;pilotVerified?:boolean;enabled?:boolean;operationalAllowed?:boolean;previewAllowed?:boolean;connectionIssue?:string;lastAt?:string;lastState?:string};
const primary='inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#00288e] px-4 py-2 text-sm font-bold text-white hover:bg-[#1e40af] disabled:opacity-50';
const secondary='inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50';
export function D4Connection({user}:{user:User}){
 const allowed=user.emailVerified&&user.email===HGESM_SECTOR_EMAIL;
 const [status,setStatus]=useState<Status|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const request=useCallback(async(body?:object)=>{
  if(auth.currentUser!==user)throw Error('Sessão alterada.');
  const token=await user.getIdToken();if(auth.currentUser!==user)throw Error('Sessão alterada.');
  const r=await fetch('/api/admin/consulta-drive/autorizacao',{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json','X-Requested-With':'XMLHttpRequest'}:{})},body:body?JSON.stringify(body):undefined,cache:'no-store'});
  const v=await r.json();if(!r.ok)throw Error(v.erro||'Integração indisponível.');return v;
 },[user]);
 const refresh=useCallback(async()=>{if(!allowed)return;try{setStatus(await request());}catch{setStatus({available:false});}},[request,allowed]);
 useEffect(()=>{void refresh();},[refresh]);
 const post=async(body:object)=>{setBusy(true);setError('');try{await request(body);await refresh();if('action' in body&&body.action==='preview')window.dispatchEvent(new Event('emprovex-d4-refresh'));}catch(e){setError(e instanceof Error?e.message:'Não foi possível concluir.');}finally{setBusy(false);}};
 if(!allowed)return null;
 if(status?.previewAllowed&&status.authorized&&status.pilotVerified)return <section aria-label="Integração ChatGPT e Drive" className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm"><div className="flex flex-wrap items-center justify-between gap-2"><div className="flex items-center gap-2"><Cloud size={20} className="text-emerald-700"/><div><h2 className="text-sm font-black">Drive conectado</h2><p className="text-xs text-slate-600">Pré-cadastro disponível · baixa bloqueada</p></div></div><button className={primary} disabled={busy} onClick={()=>void post({action:'preview'})}>{busy?'Processando…':'Processar pré-cadastro'}</button></div>{error&&<p role="alert" className="mt-2 text-sm text-amber-900">{error}</p>}<details className="mt-2 text-xs text-slate-600"><summary className="cursor-pointer">Detalhes da conexão</summary><p className="mt-1">Identidade configurada · acesso permanente verificado · piloto aprovado.</p><button className={secondary+' mt-2'} disabled={busy} onClick={()=>void refresh()}><RefreshCw size={14}/> Atualizar</button></details></section>;
 const phase=!status?'Verificando':!status.available?'Indisponível':!status.serviceMode?'Configuração pendente':!status.authorized?'Aguardando conexão':!status.pilotVerified?'Aguardando teste':status.enabled?'Ativa':status.operationalAllowed?'Pausada':'Piloto concluído';
 return <section aria-label="Integração ChatGPT e Drive" className="rounded-2xl border border-gray-100 bg-white p-4 shadow-sm sm:p-5">
  <div className="flex flex-wrap items-start justify-between gap-3"><div className="flex items-start gap-3"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-blue-50 text-[#00288e]"><Cloud size={21}/></span><div><h2 className="text-base font-black text-[#0b1c30]">Entrada automática</h2><p className="mt-1 text-sm text-slate-600">O servidor recebe os documentos das pastas autorizadas, mesmo com o navegador fechado.</p></div></div><span className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-700">{phase}</span></div>
  <div className="mt-4 grid gap-2 sm:grid-cols-3">{[['Identidade do servidor',status?.serviceMode?'Configurada':'Pendente'],['Acesso permanente',status?.authorized?'Verificado':'Pendente'],['Processamento',status?.enabled?'Ativo':status?.previewAllowed&&status?.pilotVerified?'Pré-cadastro piloto':status?.pilotVerified?'Piloto aprovado':'Pausado']].map(([label,value])=><div key={label} className="rounded-xl border border-slate-100 bg-slate-50 p-3"><p className="text-[10px] font-black uppercase tracking-wider text-slate-500">{label}</p><p className="mt-1 text-sm font-bold text-[#0b1c30]">{value}</p></div>)}</div>
  <div className="mt-4 flex flex-wrap items-center gap-2">
   {!status?<span role="status" className="text-sm">Consultando…</span>:!status.available||!status.serviceMode?<span className="text-sm">Aguardando configuração segura no Google Cloud.</span>:!status.authorized?<button className={primary} disabled={busy} onClick={()=>void post({action:'connect-service'})}>Verificar conexão permanente</button>:!status.pilotVerified?<span className="text-sm font-bold text-[#00288e]">Conexão validada. Falta o teste do servidor.</span>:status.previewAllowed?<button className={primary} disabled={busy} onClick={()=>void post({action:'preview'})}>{busy?'Processando…':'Processar pré-cadastro'}</button>:!status.operationalAllowed?<span className="text-sm font-bold text-[#00288e]">Teste documental concluído. Cadastro definitivo ainda bloqueado.</span>:status.enabled?<button className={secondary} disabled={busy} onClick={()=>void post({action:'disable'})}>Pausar entrada</button>:<button className={primary} disabled={busy} onClick={()=>void post({action:'enable'})}>Ativar entrada</button>}
   <button className={secondary} disabled={busy} onClick={()=>{setError('');void refresh();}}><RefreshCw size={16}/> Atualizar</button>
  </div>
  {status?.serviceMode&&!status.authorized&&<p role="status" className="mt-3 rounded-xl border border-amber-100 bg-amber-50 p-3 text-sm text-amber-900">O administrador compartilha a pasta exclusiva da integração uma única vez com a identidade do servidor. Não é necessário selecionar cada nota.</p>}
  {status?.lastAt&&<p className="mt-3 text-xs text-slate-600">Último ciclo: {new Date(status.lastAt).toLocaleString('pt-BR')} · {status.lastState==='success'?'Concluído':status.lastState==='retry'?'Há pedidos para retomar':'Verificar'}</p>}
  {error&&<p role="alert" className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{error}</p>}
  <p className="mt-3 flex items-center gap-2 text-xs font-medium text-slate-500"><ShieldCheck size={15}/> Nenhum cadastro definitivo ou baixa ocorre sem confirmação humana.</p>
 </section>;
}
