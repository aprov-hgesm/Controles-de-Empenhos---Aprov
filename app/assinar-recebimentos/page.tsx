'use client';
import {useEffect,useRef,useState,type PointerEvent} from 'react';
import {initializeApp,getApps} from 'firebase/app';
import {getAuth,GoogleAuthProvider,inMemoryPersistence,setPersistence,signInWithPopup,signOut,type User} from 'firebase/auth';
import {startAuthentication,startRegistration} from '@simplewebauthn/browser';
import config from '@/firebase-applet-config.json';
import {requestPilot,openPdf} from '@/features/receipt-pilot/client';
const btn='rounded-lg bg-blue-700 text-white px-4 py-3 font-semibold disabled:opacity-50';
const panel='rounded-xl bg-white border border-slate-200 p-4 space-y-3';
type Decision={termId:string;result:string;note:string};
type Point=[number,number];
type View={id:string;version:number;declaration:string;hasPasskey:boolean;documents:{termId:string;snapshot:{nf:string;ne:string;supplier:string;date:string;total:number;items:{description:string;unit:string;quantity:number}[]}}[];signature?:{time:number;decisions:Decision[];receiptStatus:string;pdfStatus:string}};
export default function SignReceipt(){
 const [token,setToken]=useState(''),[user,setUser]=useState<User|null>(null),[view,setView]=useState<View|null>(null),[checked,setChecked]=useState(false),[decisions,setDecisions]=useState<Decision[]>([]),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),[drawing,setDrawing]=useState<Point[][]>([]);
 const canvas=useRef<HTMLCanvasElement|null>(null),current=useRef<Point[]|null>(null);
 useEffect(()=>{setToken(window.location.hash.slice(1));},[]);
 useEffect(()=>{const c=canvas.current,ctx=c?.getContext('2d');if(!c||!ctx)return;ctx.clearRect(0,0,c.width,c.height);ctx.lineWidth=3;ctx.lineCap='round';ctx.strokeStyle='#102f4c';for(const s of drawing){ctx.beginPath();s.forEach(([x,y],i)=>i?ctx.lineTo(x*c.width/1000,y*c.height/1000):ctx.moveTo(x*c.width/1000,y*c.height/1000));ctx.stroke();}},[drawing]);
 async function run(fn:()=>Promise<void>){setBusy(true);setMessage('');try{await fn();}catch(e){setMessage(e instanceof Error?e.message:'Não foi possível concluir.');}finally{setBusy(false);}}
 async function login(){const app=getApps().find(a=>a.name==='receipt-signing')||initializeApp(config,'receipt-signing');const auth=getAuth(app);await setPersistence(auth,inMemoryPersistence);const provider=new GoogleAuthProvider();provider.setCustomParameters({prompt:'select_account'});const result=await signInWithPopup(auth,provider);
  try{const data=await requestPilot(result.user,{action:'view',token});setUser(result.user);setView(data);setDecisions(data.documents.map((d:{termId:string})=>({termId:d.termId,result:'confirmed',note:''})));}catch(e){await signOut(auth);throw e;}
 }
 function point(e:PointerEvent<HTMLCanvasElement>):Point{const r=e.currentTarget.getBoundingClientRect();return [Math.min(1000,Math.max(0,Math.round((e.clientX-r.left)*1000/r.width))),Math.min(1000,Math.max(0,Math.round((e.clientY-r.top)*1000/r.height)))];}
 function begin(e:PointerEvent<HTMLCanvasElement>){if(busy)return;e.currentTarget.setPointerCapture(e.pointerId);const stroke=[point(e)];current.current=stroke;setDrawing(d=>[...d,stroke]);}
 function move(e:PointerEvent<HTMLCanvasElement>){if(busy||!current.current)return;const stroke=[...current.current,point(e)];current.current=stroke;setDrawing(d=>[...d.slice(0,-1),stroke]);}
 function end(){current.current=null;}
 async function sign(){if(!user||!view)return;
  let data=await requestPilot(user,{action:'begin',token,declarationAccepted:checked,drawing,decisions});
  if(data.kind==='register'){
    const response=await startRegistration({optionsJSON:data.options});await requestPilot(user,{action:'finish',token,response});
    setView(v=>v?{...v,hasPasskey:true}:v);setMessage('Passkey cadastrada. Toque em Assinar lote para confirmar os termos.');return;
  }
  const response=await startAuthentication({optionsJSON:data.options});await requestPilot(user,{action:'finish',token,response});
  data=await requestPilot(user,{action:'view',token});setView(data);setDrawing([]);setChecked(false);setMessage('Confirmação registrada. Nenhum efeito fiscal oficial.');
  try{await requestPilot(user,{action:'finalize-pdfs',token});await requestPilot(user,{action:'send-receipt',token});setView(await requestPilot(user,{action:'view',token}));}catch{setView(await requestPilot(user,{action:'view',token}));setMessage('Confirmação registrada; vias ou e-mail podem estar pendentes.');}
 }
 return <main className="min-h-screen bg-slate-100 text-slate-900 p-4 sm:p-8"><div className="max-w-2xl mx-auto space-y-4">
 <header className={panel}><p className="text-xs uppercase font-bold tracking-widest text-blue-700">EMPROVEX · HOMOLOGAÇÃO</p><h1 className="text-2xl font-bold">Comissão de Recebimento</h1><p className="text-sm">Assinatura eletrônica por Passkey. Sem efeito de recebimento oficial.</p></header>
 {message&&<p role="status" className={panel}>{message}</p>}
 {!view?<section className={panel}><p>Entre com a conta Google cadastrada para consultar seu convite.</p><button className={btn} disabled={busy||!/^[A-Za-z0-9_-]{43}$/.test(token)} onClick={()=>run(login)}>Entrar com Google</button></section>:<>
 <section className={panel}><p className="font-bold">Lote v{view.version} · {view.documents.length} termo(s)</p><p className="text-xs break-all">{view.id}</p>{view.documents.map((d,i)=><article key={d.termId} className="border-t pt-3 space-y-2"><p className="font-bold">NF {d.snapshot.nf} · NE {d.snapshot.ne}</p><p className="text-sm">{d.snapshot.supplier} · {d.snapshot.date}</p><ul className="text-sm list-disc pl-5">{d.snapshot.items.map((item,j)=><li key={j}>{item.description} — {item.quantity} {item.unit}</li>)}</ul>
 <div className="flex flex-wrap gap-4"><button className="underline" onClick={()=>run(()=>openPdf(user!,{action:'pdf',token,termId:d.termId,kind:'original'},'original.pdf'))}>PDF original</button><button className="underline" onClick={()=>run(()=>openPdf(user!,{action:'pdf',token,termId:d.termId,kind:'term'},'termo.pdf'))}>Termo</button>{view.signature&&<button className="underline" onClick={()=>run(()=>openPdf(user!,{action:'pdf',token,termId:d.termId,kind:'signed'},'termo-registro.pdf'))}>Via com evidência</button>}</div>
 {!view.signature&&<><label className="block text-sm">Resultado<select className="block w-full border rounded p-2" value={decisions[i]?.result} onChange={e=>setDecisions(old=>old.map((x,j)=>i===j?{...x,result:e.target.value,note:''}:x))}><option value="confirmed">Concordo</option><option value="reservation">Com ressalva</option><option value="returned">Devolver</option></select></label>{decisions[i]?.result!=='confirmed'&&<textarea className="w-full border rounded p-2" aria-label="Ressalva ou motivo" placeholder="Informe a divergência" maxLength={500} value={decisions[i]?.note||''} onChange={e=>setDecisions(old=>old.map((x,j)=>i===j?{...x,note:e.target.value}:x))}/>}</>}
 </article>)}</section>
 {view.signature?<section className={panel}><h2 className="text-lg font-bold">Confirmação registrada</h2><p>{new Date(view.signature.time).toLocaleString('pt-BR')}</p><p>Comprovante: {view.signature.receiptStatus}</p>{view.signature.pdfStatus!=='ready'&&<button className={btn} disabled={busy} onClick={()=>run(async()=>{await requestPilot(user!,{action:'finalize-pdfs',token});setView(await requestPilot(user!,{action:'view',token}));})}>Concluir vias</button>}{view.signature.pdfStatus==='ready'&&view.signature.receiptStatus==='pending'&&<button className={btn} disabled={busy} onClick={()=>run(async()=>{await requestPilot(user!,{action:'send-receipt',token});setView(await requestPilot(user!,{action:'view',token}));})}>Solicitar envio do comprovante</button>}</section>:<section className={panel}>
 <label className="flex items-start gap-2"><input className="mt-1" type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)}/><span>{view.declaration}</span></label>
 <p className="font-semibold">Desenhe sua assinatura</p><canvas ref={canvas} width={640} height={220} className="w-full border-2 rounded-xl bg-slate-50 touch-none" aria-label="Área para desenhar a assinatura" onPointerDown={begin} onPointerMove={move} onPointerUp={end} onPointerCancel={end}/>
 <button className="underline" onClick={()=>{setDrawing([]);current.current=null;}}>Limpar e redesenhar</button>
 <button className={btn+' block w-full'} disabled={busy||!checked||!drawing.length||decisions.some(d=>d.result!=='confirmed'&&!d.note.trim())} onClick={()=>run(sign)}>{view.hasPasskey?'Assinar lote com Passkey':'Cadastrar Passkey'}</button>
 <p className="text-xs text-slate-600">A confirmação ocorre no aparelho; o Emprovex não recebe biometria, PIN ou chave privada.</p></section>}</>}
 </div></main>;
}
