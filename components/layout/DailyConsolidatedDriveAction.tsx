'use client';

import {useEffect,useState} from 'react';
import type {User} from 'firebase/auth';
import {CalendarClock,LockKeyhole} from 'lucide-react';
import {auth} from '../../lib/firebase';

// Separate from the temporary Drive session and backup; only a read of server policy.
export function DailyConsolidatedDriveAction({user}:{user:User}){
  const [authorizedUid,setAuthorizedUid]=useState<string|null>(null);
  useEffect(()=>{
    const controller=new AbortController();
    setAuthorizedUid(null);
    void (async()=>{
      try{
        const token=await user.getIdToken();
        if(controller.signal.aborted||auth.currentUser!==user)return;
        const response=await fetch('/api/admin/consulta-drive/consolidado-status',{
          method:'GET',headers:{Authorization:'Bearer '+token},cache:'no-store',signal:controller.signal,
        });
        if(!response.ok)return;
        const result=await response.json();
        if(!controller.signal.aborted&&auth.currentUser===user&&result.available===true&&
          result.state==='configuration-pending'&&result.scheduleEnabled===false&&result.lastConfirmedPublication===null){
          setAuthorizedUid(user.uid);
        }
      }catch{/* Fail closed; do not disturb Drive, backup or authentication. */}
    })();
    return ()=>controller.abort();
  },[user]);
  if(authorizedUid!==user.uid||auth.currentUser!==user)return null;
  return (
    <section aria-label="Consolidado diário do EMPROVEX" data-testid="daily-consolidated-drive" className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
      <div className="flex items-start gap-2">
        <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-[#00288e]" aria-hidden="true"/>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <h4 className="text-xs font-black text-slate-900">Consolidado diário</h4>
            <span className="rounded-md bg-amber-100 px-2 py-1 text-[10px] font-bold text-amber-900">Configuração pendente</span>
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-slate-600">Autorização independente do Drive atual e do backup. O serviço de consentimento ainda não está liberado.</p>
          <button type="button" disabled className="mt-2 inline-flex min-h-10 w-full cursor-not-allowed items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-2 py-2 text-xs font-bold text-slate-500">
            <LockKeyhole className="h-3.5 w-3.5 shrink-0" aria-hidden="true"/> Autorizar consolidado diário às 22h
          </button>
          <p className="mt-2 text-[10px] text-slate-600">Agendamento: desativado · Última publicação confirmada: nenhuma.</p>
        </div>
      </div>
    </section>
  );
}
