'use client';
import {useCallback,useEffect,useState} from 'react';
import type {User} from 'firebase/auth';
import Script from 'next/script';
import {Cloud,RefreshCw,FolderOpen,ShieldCheck} from 'lucide-react';
import {HGESM_SECTOR_EMAIL} from '@/lib/hgesmWorkspace';
import {auth} from '@/lib/firebase';
type Status={available:boolean;clientId?:string;connected?:boolean;authorized?:boolean;pilotVerified?:boolean;enabled?:boolean;operationalAllowed?:boolean;connectionIssue?:string;pickerApiKey?:string;pickerAppId?:string;lastAt?:string;lastState?:string};
type GoogleWindow=Window&{google?:{accounts?:{oauth2?:{initCodeClient:(opts:{client_id:string;scope:string;ux_mode:'popup';include_granted_scopes:boolean;select_account:boolean;login_hint:string;callback:(r:{code?:string;error?:string})=>void;error_callback:()=>void})=>{requestCode:()=>void};initTokenClient:(opts:{client_id:string;scope:string;include_granted_scopes:boolean;login_hint:string;callback:(r:{access_token?:string;error?:string})=>void;error_callback:()=>void})=>{requestAccessToken:(opts:{prompt:string})=>void}}};picker?:any};gapi?:{load:(name:string,callback:()=>void)=>void}};
const scope='https://www.googleapis.com/auth/drive.file';
const primary='inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#00288e] px-4 py-2 text-sm font-bold text-white hover:bg-[#1e40af] disabled:opacity-50';
const secondary='inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50';
export function D4Connection({user}:{user:User}){
 const allowed=user.emailVerified&&user.email===HGESM_SECTOR_EMAIL;
 const [status,setStatus]=useState<Status|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[pickerReady,setPickerReady]=useState(false);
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
  try{oauth.initCodeClient({client_id:status.clientId,scope,ux_mode:'popup',include_granted_scopes:false,select_account:true,login_hint:HGESM_SECTOR_EMAIL,callback:r=>{if(r.code)void post({action:'authorize',code:r.code});else{setBusy(false);setError('Autorização não concluída.');}},error_callback:()=>{setBusy(false);setError('Autorização cancelada.');}}).requestCode();}catch{setBusy(false);setError('Não foi possível abrir a autorização do Google.');}
 };
 const selectFiles=()=>{
  const google=(window as GoogleWindow).google,oauth=google?.accounts?.oauth2,picker=google?.picker;
  if(!status?.clientId||!status.pickerApiKey||!status.pickerAppId||!oauth||!pickerReady||!picker){setError('O seletor seguro do Drive ainda não está disponível.');return;}
  setBusy(true);setError('');
  try{oauth.initTokenClient({client_id:status.clientId,scope,include_granted_scopes:false,login_hint:HGESM_SECTOR_EMAIL,callback:r=>{
   if(!r.access_token){setBusy(false);setError('Não foi possível abrir os arquivos.');return;}
   try{const view=new picker.DocsView().setIncludeFolders(true).setSelectFolderEnabled(true);
    new picker.PickerBuilder().addView(view).enableFeature(picker.Feature.MULTISELECT_ENABLED).setOAuthToken(r.access_token).setDeveloperKey(status.pickerApiKey).setAppId(status.pickerAppId).setOrigin(window.location.origin).setTitle('Autorizar somente os documentos da integração').setCallback((data:any)=>{if(data.action===picker.Action.PICKED){setBusy(false);void refresh();}else if(data.action===picker.Action.CANCEL){setBusy(false);}}).build().setVisible(true);
   }catch{setBusy(false);setError('O seletor do Google não pôde ser carregado.');}
  },error_callback:()=>{setBusy(false);setError('Seleção cancelada.');}}).requestAccessToken({prompt:''});}catch{setBusy(false);setError('Não foi possível abrir a seleção de arquivos.');}
 };
 if(!allowed)return null;
 const issue=status?.connectionIssue;
 const phase=!status?'Verificando':!status.available?'Indisponível':!status.connected?'Não conectada':!status.authorized?'Acesso aos arquivos pendente':!status.pilotVerified?'Aguardando teste':status.enabled?'Ativa':status.operationalAllowed?'Pausada':'Piloto concluído';
 return <section aria-label="Integração ChatGPT e Drive" className="rounded-2xl border border-gray-100 bg-white p-4 shadow-sm sm:p-5">
  {status?.available&&<Script src="https://accounts.google.com/gsi/client" strategy="afterInteractive"/>}
  {status?.pickerApiKey&&<Script src="https://apis.google.com/js/api.js" strategy="afterInteractive" onReady={()=>{(window as GoogleWindow).gapi?.load('picker',()=>setPickerReady(true));}}/>}
  <div className="flex flex-wrap items-start justify-between gap-3"><div className="flex items-start gap-3"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-blue-50 text-[#00288e]"><Cloud size={21}/></span><div><h2 className="text-base font-black text-[#0b1c30]">Entrada automática</h2><p className="mt-1 text-sm text-slate-600">Receba documentos do ChatGPT e do Drive para conferência.</p></div></div><span className={'rounded-lg px-3 py-1.5 text-xs font-bold '+(status?.enabled?'bg-emerald-50 text-emerald-700':'bg-slate-100 text-slate-700')}>{phase}</span></div>
  <div className="mt-4 grid gap-2 sm:grid-cols-3">{[['Conta Google',status?.connected?'Conectada':'Pendente'],['Acesso aos arquivos',status?.authorized?'Verificado':'Pendente'],['Processamento',status?.enabled?'Ativo':status?.pilotVerified?'Piloto aprovado':'Pausado']].map(([label,value])=><div key={label} className="rounded-xl border border-slate-100 bg-slate-50 p-3"><p className="text-[10px] font-black uppercase tracking-wider text-slate-500">{label}</p><p className="mt-1 text-sm font-bold text-[#0b1c30]">{value}</p></div>)}</div>
  <div className="mt-4 flex flex-wrap items-center gap-2">
   {!status?<span role="status" className="text-sm">Consultando…</span>:!status.available?<span className="text-sm">Configuração segura indisponível.</span>:!status.connected||issue==='grant'?<button className={primary} disabled={busy} onClick={authorize}>Autorizar Google</button>:!status.authorized?<button className={primary} disabled={busy||!pickerReady||!status.pickerApiKey} onClick={selectFiles}><FolderOpen size={16}/> Permitir acesso aos arquivos</button>:!status.pilotVerified?<span className="text-sm font-bold text-[#00288e]">Conexão validada. Falta o teste do servidor.</span>:!status.operationalAllowed?<span className="text-sm font-bold text-[#00288e]">Teste documental concluído. Cadastro definitivo ainda bloqueado.</span>:status.enabled?<button className={secondary} disabled={busy} onClick={()=>void post({action:'disable'})}>Pausar entrada</button>:<button className={primary} disabled={busy} onClick={()=>void post({action:'enable'})}>Ativar entrada</button>}
   <button className={secondary} disabled={busy} onClick={()=>{setError('');void refresh();}}><RefreshCw size={16}/> Atualizar</button>
  </div>
  {status?.connected&&!status.authorized&&issue!=='grant'&&<div role="status" className="mt-3 rounded-xl border border-amber-100 bg-amber-50 p-3 text-sm text-amber-900"><p className="font-bold">{issue==='folders'?'Selecione as pastas da integração.':issue==='probe'?'Selecione o PDF de teste.':'Selecione o pacote de teste e seus documentos.'}</p><p className="mt-1">O Google protege arquivos criados por outros aplicativos. Permita somente a raiz Integração ChatGPT–EMPROVEX, Entrada, Pendentes, Concluídas, os arquivos e a pasta do piloto. A seleção pode ser repetida para os itens que faltarem.</p>{!status.pickerApiKey&&<p className="mt-2 font-bold">O seletor seguro precisa ser habilitado pelo administrador do Google Cloud. A integração permanece pausada.</p>}<details className="mt-2"><summary className="cursor-pointer text-xs font-bold">Detalhes técnicos</summary><p className="mt-1 text-xs">Escopo limitado drive.file. A seleção individual não concede acesso automático a futuros arquivos externos.</p></details></div>}
  {status?.lastAt&&<p className="mt-3 text-xs text-slate-600">Último ciclo: {new Date(status.lastAt).toLocaleString('pt-BR')} · {status.lastState==='success'?'Concluído':status.lastState==='retry'?'Há pedidos para retomar':'Verificar'}</p>}
  {error&&<p role="alert" className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{error}</p>}
  <p className="mt-3 flex items-center gap-2 text-xs font-medium text-slate-500"><ShieldCheck size={15}/> Nenhum cadastro definitivo ou baixa ocorre sem confirmação humana.</p>
 </section>;
}
