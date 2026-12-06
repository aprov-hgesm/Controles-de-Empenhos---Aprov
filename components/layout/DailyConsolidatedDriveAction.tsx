'use client';

import {useEffect,useRef,useState} from 'react';
import type {User} from 'firebase/auth';
import {CalendarClock,LockKeyhole,ExternalLink,RefreshCw,CheckCircle2} from 'lucide-react';
import {auth} from '../../lib/firebase';

type ConsentState='configuration-pending'|'authorization-pending'|'authorized'|'needs-reconnect';
type Status={available:true;state:ConsentState;scheduleEnabled:false;lastConfirmedPublication:null;scope?:'homologacao'|'aprov';manualEnabled?:boolean;oauthMode?:'testing'|'production'|'internal';consentUrl?:string};
const labels:Record<ConsentState,string>={'configuration-pending':'Configuração pendente','authorization-pending':'Autorização pendente','authorized':'Autorizada','needs-reconnect':'Precisa reconectar'};
function safeStart(value:unknown):value is string{
  return typeof value==='string'&&/^https:\/\/emprovex-drive-(?:homolog|aprov)-consent-\d{1,20}\.southamerica-east1\.run\.app\/consent\/start$/.test(value);
}
function validStatus(v:unknown):v is Status{
  if(!v||typeof v!=='object')return false;
  const s=v as Status;
  return s.available===true&&Object.hasOwn(labels,s.state)&&s.scheduleEnabled===false&&s.lastConfirmedPublication===null&&
    (s.state==='configuration-pending'||((s.scope==='homologacao'||s.scope==='aprov')&&['testing','production','internal'].includes(s.oauthMode||'')&&
      (s.state==='authorized'?s.consentUrl===undefined:safeStart(s.consentUrl))));
}
export function DailyConsolidatedDriveAction({user}:{user:User}){
  const [result,setResult]=useState<{uid:string;status:Status}|null>(null);
  const [refresh,setRefresh]=useState(0);
  const [checking,setChecking]=useState(false);
  const [publication,setPublication]=useState<{state:'running'|'success'|'failure';asOf?:string}|null>(null);
  const pendingRequest=useRef<string|null>(null);
  const sending=useRef(false);
  useEffect(()=>{
    let controller:AbortController|null=null;
    const load=()=>{
      controller?.abort();
      const current=new AbortController();controller=current;setChecking(true);
      void (async()=>{
        try{
          const token=await user.getIdToken();
          if(current.signal.aborted||auth.currentUser!==user)return;
          const response=await fetch('/api/admin/consulta-drive/consolidado-status',{
            method:'GET',headers:{Authorization:'Bearer '+token},cache:'no-store',signal:current.signal,
          });
          const data=response.ok?await response.json():null;
          if(!current.signal.aborted&&auth.currentUser===user)setResult(validStatus(data)?{uid:user.uid,status:data}:null);
        }catch{if(!current.signal.aborted)setResult(null);}
        finally{if(!current.signal.aborted)setChecking(false);}
      })();
    };
    const visible=()=>{if(document.visibilityState==='visible')load();};
    load();
    window.addEventListener('focus',load);document.addEventListener('visibilitychange',visible);
    return ()=>{controller?.abort();window.removeEventListener('focus',load);document.removeEventListener('visibilitychange',visible);};
  },[user,refresh]);
  if(result?.uid!==user.uid||auth.currentUser!==user)return null;
  const status=result.status,ready=!checking&&safeStart(status.consentUrl)&&
    (status.state==='authorization-pending'||status.state==='needs-reconnect');
  const generate=async()=>{
    if(sending.current||checking||auth.currentUser!==user||status.scope!=='aprov'||status.state!=='authorized'||status.manualEnabled!==true)return;
    sending.current=true;setPublication({state:'running'});
    const storageKey='emprovex:consolidado:manual:'+user.uid;
    try{
      let id=pendingRequest.current;
      if(!id){try{id=sessionStorage.getItem(storageKey);}catch{}}
      if(!id||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id))id=crypto.randomUUID();
      pendingRequest.current=id;try{sessionStorage.setItem(storageKey,id);}catch{}
      const token=await user.getIdToken();
      if(auth.currentUser!==user)throw Error('Sessão alterada');
      const r=await fetch('/api/admin/consulta-drive/consolidado-manual',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({requestId:id}),cache:'no-store'});
      const v=r.ok?await r.json():null;
      if(!v||v.status!=='PUBLICADO'||v.requestId!==id||v.scheduleEnabled!==false||!Number.isFinite(Date.parse(v.asOf)))throw Error('Não confirmado');
      pendingRequest.current=null;try{sessionStorage.removeItem(storageKey);}catch{}
      if(auth.currentUser===user)setPublication({state:'success',asOf:v.asOf});
    }catch{if(auth.currentUser===user)setPublication({state:'failure'});}
    finally{sending.current=false;}
  };
  const open=()=>{
    if(ready&&safeStart(status.consentUrl)&&auth.currentUser===user)window.open(status.consentUrl,'_blank','noopener,noreferrer');
  };
  return (
    <section aria-label="Consolidado diário do EMPROVEX" data-testid="daily-consolidated-drive" className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
      <div className="flex items-start gap-2">
        <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-[#00288e]" aria-hidden="true"/>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <h4 className="text-xs font-black text-slate-900">Consolidado diário</h4>
            <span role="status" className={`rounded-md px-2 py-1 text-[10px] font-bold ${status.state==='authorized'?'bg-emerald-100 text-emerald-900':'bg-amber-100 text-amber-900'}`}>{checking?'Verificando…':labels[status.state]}</span>
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-slate-600">Autorização independente do Drive atual e do backup. {status.state==='configuration-pending'?'O serviço de consentimento ainda não está liberado.':status.state==='authorized'?'A autorização offline do servidor foi verificada.':'Autorize a conta Google na nova aba e volte a esta janela.'}</p>
          {status.state!=='authorized'?(
            <button type="button" disabled={!ready} onClick={open} className="mt-2 inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-2 py-2 text-xs font-bold text-[#00288e] disabled:cursor-not-allowed disabled:text-slate-500">
              {ready?<ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true"/>:<LockKeyhole className="h-3.5 w-3.5 shrink-0" aria-hidden="true"/>} Autorizar consolidado diário às 22h
            </button>
          ):<p className="mt-2 flex items-center gap-1.5 text-xs font-bold text-emerald-800"><CheckCircle2 className="h-4 w-4" aria-hidden="true"/> Acesso offline confirmado</p>}
          {status.scope&&<button type="button" disabled={checking} onClick={()=>setRefresh(v=>v+1)} className="mt-2 inline-flex min-h-8 items-center gap-1 text-xs font-bold text-[#00288e] disabled:opacity-50"><RefreshCw className="h-3.5 w-3.5" aria-hidden="true"/> Verificar autorização</button>}
          {status.scope==='aprov'&&status.state==='authorized'&&status.manualEnabled===true&&(
            <button type="button" disabled={checking||publication?.state==='running'} onClick={()=>void generate()} className="mt-2 inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-lg bg-[#00288e] px-2 py-2 text-xs font-bold text-white disabled:opacity-50">
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true"/> {publication?.state==='running'?'Gerando…':publication?.state==='failure'?'Verificar / repetir solicitação':'Gerar consolidado agora'}
            </button>
          )}
          {publication?.state==='success'&&<p role="status" className="mt-1 text-xs font-bold text-emerald-800">Publicado e relido · {new Date(publication.asOf!).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})}</p>}
          {publication?.state==='failure'&&<p role="alert" className="mt-1 text-xs text-amber-900">Publicação não confirmada. Repetir verifica o mesmo pedido, sem duplicar arquivos.</p>}
          {status.oauthMode==='testing'&&<p className="mt-1 text-[10px] text-amber-900">Modo Testing: a autorização pode expirar em sete dias.</p>}
          <p className="mt-2 text-[10px] text-slate-600">Agendamento: desativado · Última publicação: não verificada nesta janela.</p>
        </div>
      </div>
    </section>
  );
}
