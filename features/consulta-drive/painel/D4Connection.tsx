'use client';
import {useCallback,useEffect,useState} from 'react';
import type {User} from 'firebase/auth';
import Script from 'next/script';
import {HGESM_SECTOR_EMAIL} from '@/lib/hgesmWorkspace';
import {auth} from '@/lib/firebase';
type Status={available:boolean;clientId?:string;authorized?:boolean;pilotVerified?:boolean;enabled?:boolean;operationalAllowed?:boolean;lastAt?:string;lastState?:string};
type GoogleWindow=Window&{google?:{accounts?:{oauth2?:{initCodeClient:(opts:{client_id:string;scope:string;ux_mode:'popup';include_granted_scopes:boolean;select_account:boolean;login_hint:string;callback:(r:{code?:string;error?:string})=>void;error_callback:()=>void})=>{requestCode:()=>void}}}}};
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
 const post=async(body:object)=>{setBusy(true);setError('');try{await request(body);await refresh();}catch(e){setError(e instanceof Error?e.message:'Não foi possível concluir.');}finally{setBusy(false);}};
 const authorize=()=>{
  const oauth=(window as GoogleWindow).google?.accounts?.oauth2;
  if(!status?.clientId||!oauth){setError('Google ainda não disponível. Atualize e tente novamente.');return;}
  setBusy(true);setError('');
  try{oauth.initCodeClient({client_id:status.clientId,scope:'https://www.googleapis.com/auth/drive.file',ux_mode:'popup',include_granted_scopes:false,select_account:true,login_hint:HGESM_SECTOR_EMAIL,callback:r=>{if(r.code)void post({action:'authorize',code:r.code});else{setBusy(false);setError('Autorização não concluída.');}},error_callback:()=>{setBusy(false);setError('Autorização cancelada.');}}).requestCode();}catch{setBusy(false);setError('Não foi possível abrir a autorização do Google.');}
 };
 if(!allowed)return null;
 const button='min-h-10 rounded-lg bg-[#00288e] px-4 py-2 font-semibold text-white disabled:opacity-50';
 return <section aria-label="Integração ChatGPT e Drive" className="mb-4 rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-700">
  {status?.available&&<Script src="https://accounts.google.com/gsi/client" strategy="afterInteractive"/>}
  <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold text-slate-900">Entrada automática · ChatGPT e Drive</h2><span className={status?.enabled?'font-semibold text-emerald-700':'text-slate-500'}>{status?.enabled?'Ativa':'Pausada'}</span></div>
  <p className="mt-1">Pré-cadastro de notas e consulta de documentos. O cadastro definitivo continua dependendo da sua confirmação.</p>
  <div className="mt-3 flex flex-wrap items-center gap-3">
   {!status?<span role="status">Consultando…</span>:!status.available?<span>Configuração segura pendente.</span>:!status.authorized?<button className={button} disabled={busy} onClick={authorize}>Autorizar Google</button>:!status.pilotVerified?<span>Autorizado. Primeiro teste no servidor pendente.</span>:!status.operationalAllowed?<span>Teste documental concluído. Operação fiscal ainda bloqueada.</span>:status.enabled?<button className="min-h-10 rounded-lg border px-4" disabled={busy} onClick={()=>void post({action:'disable'})}>Pausar entrada</button>:<button className={button} disabled={busy} onClick={()=>void post({action:'enable'})}>Ativar entrada</button>}
   <button className="min-h-10 rounded-lg px-3 underline" disabled={busy} onClick={()=>void refresh()}>Atualizar</button>
  </div>
  {status?.lastAt&&<p className="mt-2 text-xs">Último ciclo: {new Date(status.lastAt).toLocaleString('pt-BR')} · {status.lastState==='success'?'Concluído':status.lastState==='retry'?'Há pedidos para retomar':'Verificar'}</p>}
  {error&&<p role="alert" className="mt-2 text-amber-800">{error}</p>}
 </section>;
}
