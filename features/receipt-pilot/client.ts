import type { User } from 'firebase/auth';
import { getWorkspaceDriveRuntime } from '@/lib/workspaceDriveRuntime';

export async function requestPilot(user:User,body:Record<string,unknown>,pdf=false,drive=false,timeoutMs?:number){
  const runtime=drive?getWorkspaceDriveRuntime():null;
  const controller=timeoutMs?new AbortController():null;
  const timer=controller?setTimeout(()=>controller.abort(),timeoutMs):null;
  try{
    const res=await fetch('/api/comissoes-recebimento',{method:'POST',cache:'no-store',signal:controller?.signal,
      headers:{Authorization:'Bearer '+await user.getIdToken(),'Content-Type':'application/json',...(runtime?{'X-Emprovex-Drive-Token':runtime.session.accessToken}:{})},body:JSON.stringify(body)});
    if(!res.ok){const e=await res.json().catch(()=>null);throw new Error(e?.erro||([502,503,504].includes(res.status)?'O servidor não confirmou a operação. Atualize a lista antes de repetir; a remessa pode ter sido preparada.':'Operação indisponível.'));}
    return await (pdf?res.blob():res.json());
  }catch(error){
    if(controller?.signal.aborted)throw new Error('O servidor demorou para responder. Confira a conexão e atualize o estado da remessa antes de tentar novamente.');
    throw error;
  }finally{if(timer)clearTimeout(timer);}
}
export async function openPdf(user:User,body:Record<string,unknown>,filename='documento.pdf'){
  const blob=await requestPilot(user,body,true,false,60000);
  const url=URL.createObjectURL(blob);const link=document.createElement('a');link.href=url;link.download=filename;link.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
}

export async function viewPdf(user:User,body:Record<string,unknown>){
 const tab=window.open('about:blank','_blank');
 if(tab)tab.opener=null;
 try{const blob=await requestPilot(user,body,true,false,60000),url=URL.createObjectURL(blob);
 if(tab)tab.location.href=url;else{const link=document.createElement('a');link.href=url;link.download='consolidado.pdf';link.click();}
 setTimeout(()=>URL.revokeObjectURL(url),120000);
 }catch(e){tab?.close();throw e;}
}
export async function readUpload(file:File){
 if(file.size>20*1024*1024)throw new Error('PDF individual excede a capacidade de upload de 20 MiB.');
 return new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=reject;reader.readAsDataURL(file);});
}
// One operation per PDF, with resumable server-side revision checks, not a fixed lot size.
export async function finishConsolidatedPdfs(user:User,context:Record<string,unknown>,count:number,progress:(s:string)=>void,shouldContinue=()=>true){
 for(let i=0;i<=count;i++){if(!shouldContinue())return;const r=await requestPilot(user,{action:'finalize-pdfs',...context},false,false,60000);if(r.ready)return;progress('Atualizando consolidados: '+(i+1)+' de '+count);}
 throw new Error('Há vias pendentes por alteração simultânea. Atualize para continuar.');
}


export async function verifyPublicReceipt(code:string){
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),30000);
 try{
  const res=await fetch('/api/comissoes-recebimento',{method:'POST',cache:'no-store',signal:controller.signal,
   headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'verify-public',code}),credentials:'omit',referrerPolicy:'no-referrer'});
  if(!res.ok){const e=await res.json().catch(()=>null);throw new Error(e?.erro||'Registro indisponível.');}
  return await res.json();
 }catch(error){if(controller.signal.aborted)throw new Error('A consulta demorou para responder. Tente verificar novamente.');throw error;}
 finally{clearTimeout(timer);}
}

// Anonymous retrieval is POSTed with only its opaque verification code. No Drive URL,
// Firebase credential or query-string token is used, and the response is the stored signed bytes.
export async function publicDeclarationPdf(code:string,download=false){
 const tab=download?null:window.open('about:blank','_blank');
 if(tab)tab.opener=null;
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),60000);
 try{
  const res=await fetch('/api/comissoes-recebimento',{method:'POST',cache:'no-store',signal:controller.signal,credentials:'omit',referrerPolicy:'no-referrer',
   headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'verify-public-declaration',code})});
  if(!res.ok){const e=await res.json().catch(()=>null);throw new Error(e?.erro||'Declaração assinada indisponível.');}
  if(!res.headers.get('Content-Type')?.startsWith('application/pdf'))throw new Error('Resposta de PDF inválida.');
  const url=URL.createObjectURL(await res.blob());
  if(tab)tab.location.href=url;else{const link=document.createElement('a');link.href=url;link.download='Declaracao_Gov_br_assinada.pdf';link.click();}
  setTimeout(()=>URL.revokeObjectURL(url),120000);
 }catch(error){tab?.close();if(controller.signal.aborted)throw new Error('A declaração demorou para responder. Tente novamente.');throw error;}
 finally{clearTimeout(timer);}
}
