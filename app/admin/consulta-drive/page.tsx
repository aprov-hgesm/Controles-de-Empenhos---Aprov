'use client';
import { useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { Loader2 } from 'lucide-react';
import { auth } from '@/lib/firebase';
import {getWorkspaceDriveRuntime} from '@/lib/workspaceDriveRuntime';
import {D4Connection} from '@/features/consulta-drive/painel/D4Connection';
import { FounderQueue, PanelError, PanelFrame } from '@/features/consulta-drive/painel/FounderQueue';

export default function FounderPanel(){
  const [user,setUser]=useState<User|null|undefined>();
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    const timer=window.setTimeout(()=>setFailed(true),12000);
    const unsubscribe=onAuthStateChanged(auth,current=>{window.clearTimeout(timer);setFailed(false);setUser(current);},()=>{window.clearTimeout(timer);setFailed(true);setUser(null);});
    return ()=>{window.clearTimeout(timer);unsubscribe();};
  },[]);
  return <PanelFrame>{failed?<section role="alert" className="rounded-2xl border border-rose-200 bg-white p-5 text-sm">Não foi possível verificar a sessão. <a className="font-bold underline" href="/central-empenhos">Voltar ao acesso</a></section>:user?<><D4Connection key={'d4-'+user.uid} user={user}/><FounderQueue key={user.uid} request={async(suffix='',body)=>{
    if(auth.currentUser!==user)throw new PanelError(401,'Sessão alterada.');
    const token=await user.getIdToken();
    if(auth.currentUser!==user)throw new PanelError(401,'Sessão alterada.');
    const response=await fetch('/api/admin/consulta-drive'+suffix,{method:body?'POST':'GET',cache:'no-store',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...(getWorkspaceDriveRuntime()?{'X-Emprovex-Drive-Token':getWorkspaceDriveRuntime()!.session.accessToken}:{})},body:body?JSON.stringify(body):undefined});
    if(auth.currentUser!==user)throw new PanelError(401,'Sessão alterada.');
    if(!response.ok){const result=await response.json().catch(()=>null);throw new PanelError(response.status,result?.erro||'Não foi possível consultar a fila.');}
    return response;
  }}/></>:<section role="status" className="rounded-2xl border border-slate-200 bg-white p-5 text-sm">{user===undefined?<span className="flex items-center gap-2"><Loader2 className="motion-safe:animate-spin" size={18} aria-hidden/> Verificando sessão…</span>:<>Entre com a conta fundadora autorizada. <a className="font-bold underline" href="/central-empenhos">Voltar ao acesso</a></>}</section>}</PanelFrame>;
}
