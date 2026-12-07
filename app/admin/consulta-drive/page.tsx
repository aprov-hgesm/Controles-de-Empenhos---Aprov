'use client';
import { useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { Loader2 } from 'lucide-react';
import { auth } from '@/lib/firebase';
import {IntegrationSurface} from '@/features/consulta-drive/painel/IntegrationSurface';
import {PanelFrame} from '@/features/consulta-drive/painel/FounderQueue';

export default function FounderPanel(){
  const [user,setUser]=useState<User|null|undefined>();
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    const timer=window.setTimeout(()=>setFailed(true),12000);
    const unsubscribe=onAuthStateChanged(auth,current=>{window.clearTimeout(timer);setFailed(false);setUser(current);},()=>{window.clearTimeout(timer);setFailed(true);setUser(null);});
    return ()=>{window.clearTimeout(timer);unsubscribe();};
  },[]);
  return <PanelFrame>{failed?<section role="alert" className="rounded-2xl border border-rose-200 bg-white p-5 text-sm">Não foi possível verificar a sessão. <a className="font-bold underline" href="/central-empenhos">Voltar ao acesso</a></section>:user?<IntegrationSurface key={user.uid} user={user} embedded={false}/>:<section role="status" className="rounded-2xl border border-slate-200 bg-white p-5 text-sm">{user===undefined?<span className="flex items-center gap-2"><Loader2 className="motion-safe:animate-spin" size={18} aria-hidden/> Verificando sessão…</span>:<>Entre com a conta fundadora autorizada. <a className="font-bold underline" href="/central-empenhos">Voltar ao acesso</a></>}</section>}</PanelFrame>;
}
