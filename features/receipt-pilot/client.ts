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

export async function viewPdf(user:User,body:Record<string,unknown>){
 const tab=window.open('about:blank','_blank');
 if(tab)tab.opener=null;
 try{const blob=await requestPilot(user,body,true),url=URL.createObjectURL(blob);
 if(tab)tab.location.href=url;else{const link=document.createElement('a');link.href=url;link.download='consolidado.pdf';link.click();}
 setTimeout(()=>URL.revokeObjectURL(url),120000);
 }catch(e){tab?.close();throw e;}
}
export async function readUpload(file:File){
 if(file.size>20*1024*1024)throw new Error('PDF individual excede a capacidade de upload de 20 MiB.');
 return new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=reject;reader.readAsDataURL(file);});
}
// One operation per PDF, with resumable server-side revision checks, not a fixed lot size.
export async function finishConsolidatedPdfs(user:User,context:Record<string,unknown>,count:number,progress:(s:string)=>void){
 for(let i=0;i<=count;i++){const r=await requestPilot(user,{action:'finalize-pdfs',...context});if(r.ready)return;progress('Atualizando consolidados: '+(i+1)+' de '+count);}
 throw new Error('Há vias pendentes por alteração simultânea. Atualize para continuar.');
}


export async function verifyPublicReceipt(code:string){
 const res=await fetch('/api/comissoes-recebimento',{method:'POST',cache:'no-store',
  headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'verify-public',code})});
 if(!res.ok){const e=await res.json().catch(()=>null);throw new Error(e?.erro||'Registro indisponível.');}
 return res.json();
}
