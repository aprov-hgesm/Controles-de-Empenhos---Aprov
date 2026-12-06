'use client';
import {useCallback,useEffect,useState} from 'react';
import type {User} from 'firebase/auth';
import {CalendarClock,CheckCircle2,Loader2} from 'lucide-react';
import {HGESM_SECTOR_EMAIL,HGESM_WORKSPACE_ID,HGESM_UG} from '../../lib/hgesmWorkspace';
import type {ResolvedWorkspaceContext} from '../../lib/workspaceContext';
type Status={available:boolean;clientId?:string;authorized?:boolean;needsReconnect?:boolean;pilotVerified?:boolean;scheduleEnabled?:boolean;schedulerReady?:boolean;scheduleRequested?:boolean;lastState?:string;lastAt?:string;lastSuccessAt?:string};
type CodeResponse={code?:string;error?:string};
type CodeClient={requestCode:()=>void};
type GoogleWindow=Window&{google?:{accounts?:{oauth2?:{initCodeClient:(options:{client_id:string;scope:string;ux_mode:'popup';include_granted_scopes:boolean;select_account:boolean;login_hint:string;callback:(r:CodeResponse)=>void;error_callback:()=>void})=>CodeClient}}}};
export function OfflineBackupPanel({user,context,visible}:{user:User|null;context:ResolvedWorkspaceContext;visible:boolean}){
 const allowed=!!user&&user.emailVerified&&user.email===HGESM_SECTOR_EMAIL&&context.status==='sector'&&context.workspaceId===HGESM_WORKSPACE_ID&&context.ug===HGESM_UG&&context.canLoadOperationalData;
 const [status,setStatus]=useState<Status|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const refresh=useCallback(async()=>{
  if(!allowed||!user)return;
  try{
   const res=await fetch('/api/admin/backup-offline',{headers:{Authorization:'Bearer '+await user.getIdToken()},cache:'no-store'});
   if(!res.ok)throw Error();setStatus(await res.json());
  }catch{setStatus({available:false});}
 },[allowed,user]);
 useEffect(()=>{if(visible)void refresh();},[visible,refresh]);
 const post=async(body:object)=>{
  if(!user)return;setBusy(true);setError('');
  try{
   const r=await fetch('/api/admin/backup-offline',{method:'POST',headers:{Authorization:'Bearer '+await user.getIdToken(),'Content-Type':'application/json','X-Requested-With':'XMLHttpRequest'},body:JSON.stringify(body),cache:'no-store'});
   if(!r.ok)throw Error();await refresh();
  }catch{setError('Não foi possível concluir. A proteção manual continua funcionando.');}
  finally{setBusy(false);}
 };
 const authorize=()=>{
  const oauth=(window as GoogleWindow).google?.accounts?.oauth2;
  if(!status?.clientId||!oauth){setError('O Google ainda não está disponível. Tente novamente.');return;}
  setBusy(true);setError('');
  try{oauth.initCodeClient({client_id:status.clientId,scope:'https://www.googleapis.com/auth/drive.file',ux_mode:'popup',include_granted_scopes:false,select_account:true,login_hint:HGESM_SECTOR_EMAIL,
   callback:r=>{if(r.code)void post({action:'authorize',code:r.code});else{setBusy(false);setError('Autorização não concluída.');}},
   error_callback:()=>{setBusy(false);setError('Autorização cancelada ou indisponível.');}}).requestCode();}
  catch{setBusy(false);setError('Não foi possível abrir a autorização do Google.');}
 };
 if(!allowed)return null;
 return <section aria-label="Backup automático diário" className="rounded-xl border border-slate-200 p-3 text-xs text-slate-600">
  <div className="flex items-center justify-between gap-2"><h4 className="flex items-center gap-2 text-sm font-semibold text-slate-900"><CalendarClock className="h-4 w-4 text-[#00288e]"/>Backup automático diário</h4>{status?.scheduleEnabled?<span className="flex items-center gap-1 font-semibold text-emerald-700"><CheckCircle2 className="h-4 w-4"/>Ativo</span>:<span className="font-medium text-slate-500">Desativado</span>}</div>
  <p className="mt-2">Todos os dias às 22h, mesmo com o EMPROVEX fechado.</p>
  {!status?<p role="status" className="mt-2">Consultando...</p>:!status.available?<p className="mt-2">Configuração segura ainda pendente. O backup manual continua disponível.</p>:status.needsReconnect||!status.authorized?<button type="button" disabled={busy} onClick={authorize} className="mt-3 min-h-10 w-full rounded-lg bg-[#00288e] px-3 font-semibold text-white disabled:opacity-50">{busy?'Autorizando...':'Autorizar backup diário às 22h'}</button>:
   <><p className="mt-2 text-emerald-700">Autorização do Google confirmada.</p>{!status.pilotVerified?<p className="mt-1">Falta confirmar o primeiro backup no servidor, sem navegador aberto.</p>:!status.scheduleEnabled?<><p className="mt-1">Teste em segundo plano concluído.</p>{status.schedulerReady&&!status.scheduleRequested?<button type="button" disabled={busy} onClick={()=>void post({action:'enable'})} className="mt-2 min-h-10 w-full rounded-lg bg-[#00288e] px-3 font-semibold text-white disabled:opacity-50">Ativar rotina das 22h</button>:<p className="mt-1">Aguardando liberação do agendamento no servidor.</p>}</>:<p className="mt-1">Próxima execução às 22h (horário de Brasília).</p>}
   {status.lastAt&&<p className="mt-1">Última tentativa: {new Date(status.lastAt).toLocaleString('pt-BR')} · {status.lastState==='success'?'Concluída':status.lastState==='original-saved'?'Cópia pendente':status.lastState==='failed'?'Falhou':'Em verificação'}</p>}
   {status.lastSuccessAt&&status.lastState!=='success'&&<p className="mt-1">Último backup concluído: {new Date(status.lastSuccessAt).toLocaleString('pt-BR')}</p>}
   <button type="button" disabled={busy} onClick={()=>void post({action:'disable'})} className="mt-2 min-h-9 text-slate-500 underline underline-offset-2">Desativar autorização no EMPROVEX</button></>}
  {error&&<p role="alert" className="mt-2 text-amber-800">{error}</p>}
 </section>;
}
