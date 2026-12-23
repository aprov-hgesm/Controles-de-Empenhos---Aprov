import type { User } from 'firebase/auth';
import { getWorkspaceDriveRuntime } from '@/lib/workspaceDriveRuntime';

export async function requestPilot(user:User,body:Record<string,unknown>,pdf=false,drive=false){
  const runtime=drive?getWorkspaceDriveRuntime():null;
  const res=await fetch('/api/comissoes-recebimento',{method:'POST',cache:'no-store',
    headers:{Authorization:'Bearer '+await user.getIdToken(),'Content-Type':'application/json',...(runtime?{'X-Emprovex-Drive-Token':runtime.session.accessToken}:{})},body:JSON.stringify(body)});
  if(!res.ok){const e=await res.json().catch(()=>null);throw new Error(e?.erro||'Operação indisponível.');}
  if(pdf)return res.blob();
  return res.json();
}
export async function openPdf(user:User,body:Record<string,unknown>,filename='documento.pdf'){
  const blob=await requestPilot(user,body,true);
  const url=URL.createObjectURL(blob);const link=document.createElement('a');link.href=url;link.download=filename;link.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
