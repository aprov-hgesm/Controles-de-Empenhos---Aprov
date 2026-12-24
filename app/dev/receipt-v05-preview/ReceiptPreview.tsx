'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {ReceiptAdmin} from '@/features/receipt-pilot/ReceiptAdmin';
import {ToastNotification} from '@/components/layout/ToastNotification';
import type {User} from 'firebase/auth';
const mockUser={getIdToken:async()=>'fixture-only'} as User;
export function ReceiptPreview(){
 const [toast,setToast]=useState<{message:string;type:'success'|'error'|'info';durationMs?:number;sequence?:number}|null>(null);
 const timer=useRef<ReturnType<typeof setTimeout>|null>(null),sequence=useRef(0);
 const showToast=useCallback((message:string,type:'success'|'error'|'info'='success',durationMs=4000)=>{
  if(timer.current)clearTimeout(timer.current);
  setToast({message,type,durationMs,sequence:++sequence.current});
  timer.current=setTimeout(()=>setToast(null),durationMs);
 },[]);
 useEffect(()=>()=>{if(timer.current)clearTimeout(timer.current);},[]);
 return <main className="min-h-screen bg-slate-100 p-3 sm:p-8"><ToastNotification toast={toast} onClose={()=>setToast(null)}/><ReceiptAdmin user={mockUser} showToast={showToast} invoices={[]} comissoes={[]} commissionRegistry={<p>Cadastro de designações (fixture)</p>}/></main>;
}
