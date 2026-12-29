'use client';
import {useEffect,useRef,useState,type PointerEvent} from 'react';
import {initializeApp,getApps} from 'firebase/app';
import {getAuth,GoogleAuthProvider,inMemoryPersistence,setPersistence,signInWithPopup,signOut,type User} from 'firebase/auth';
import {CheckCircle2,ClipboardCheck,Download,ExternalLink,FileText,FileSignature,KeyRound,ShieldCheck,Upload,RefreshCw,ChevronDown,LoaderCircle,AlertCircle,LogOut} from 'lucide-react';
import config from '@/firebase-applet-config.json';
import {requestPilot,openPdf,viewPdf,finishConsolidatedPdfs,readUpload,verifyPublicReceipt,publicDeclarationPdf} from '@/features/receipt-pilot/client';
import {planReceiptAuxiliary} from '@/features/receipt-pilot/declarationFlow.mjs';
import {receiptButton,receiptSecondary,receiptField as field,receiptPanel as panel,receiptHero as hero,Badge,SectionTitle,GovStatus,archiveReceived} from '@/features/receipt-pilot/ReceiptUi';

const interactive=' cursor-pointer transition duration-150 active:scale-[.98] hover:shadow-md disabled:cursor-not-allowed disabled:hover:shadow-none disabled:active:scale-100 motion-reduce:transition-none';
const btn=receiptButton+interactive;
const secondary=receiptSecondary+interactive;
const verificationUrl=(code:string)=>'/assinar-recebimentos?ui=20261223v09#verify='+encodeURIComponent(code);
function Progress({text}:{text:string}){
 return <div role="status" aria-live="polite" data-testid="receipt-operation" className="flex flex-wrap items-center gap-3 rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm text-[#071b39]">
  <LoaderCircle aria-hidden className="size-5 shrink-0 animate-spin motion-reduce:animate-none"/><p className="min-w-0 flex-1 font-bold">{text}</p>
 </div>;
}
function validDrawing(strokes:Point[][]){
 const points=strokes.reduce((n,s)=>n+s.length,0);
 return strokes.length>0&&strokes.length<=64&&strokes.every(s=>s.length>=2)&&points>=6&&points<=4096&&strokes.reduce((sum,s)=>sum+s.slice(1).reduce((n,p,i)=>n+Math.hypot(p[0]-s[i][0],p[1]-s[i][1]),0),0)>=100;
}
type Decision={termId:string;result:string;note:string};
type Point=[number,number];
type Verification={code:string;version:number;termHash:string;name:string;role:string;time:number;method:string;outcome:string;superseded:boolean;revoked:boolean;synthetic:boolean;govStatus:string;archiveHash?:string;validationMethod?:string};
type View={id:string;version:number;declaration:string;manifestHash:string;synthetic?:boolean;realInvoiceTest?:boolean;memberId?:string;members?:{memberId:string;name:string;role:string;time?:number;revokedAt?:number}[];documents:{termId:string;snapshot:{nf:string;ne:string;supplier:string;date:string;total:number;items:{description:string;unit:string;quantity:number}[]}}[];signature?:{time:number;decisions:Decision[];keys:string[];receiptStatus:string;pdfStatus:string;govStatus:string;declarationReady?:boolean}};
const dateTime=(time:number)=>new Date(time).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'});
const money=(value:number)=>value.toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const resultLabels:Record<string,string>={confirmed:'Assinatura eletrônica registrada',reservation:'Assinatura eletrônica com ressalva',returned:'Devolvido'};
function CompletionCard({view,busy,onExit}:{view:View;busy:boolean;onExit:()=>void}){
 if(!view.signature||!archiveReceived(view.signature.govStatus))return null;
 return <section id="receipt-complete" data-testid="receipt-complete" tabIndex={-1} role="status" className="scroll-mt-24 rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50 to-white p-5 sm:p-6 shadow-sm space-y-4">
  <div className="flex gap-4 items-start"><CheckCircle2 aria-hidden className="size-12 shrink-0 text-emerald-600"/><div><h2 className="text-2xl font-black tracking-tight text-emerald-900">Processo concluído</h2><p className="mt-1 text-sm text-emerald-800">Sua assinatura eletrônica foi registrada e a declaração individual assinada pelo Gov.br está arquivada. Sua participação nesta remessa está concluída.</p></div></div>
  <dl className="grid gap-2 text-sm sm:grid-cols-2"><div className="rounded-xl bg-white border border-emerald-100 p-3"><dt className="text-xs text-slate-600">Documentos desta remessa</dt><dd className="mt-1 font-bold text-emerald-900">{view.documents.length}</dd></div><div className="rounded-xl bg-white border border-emerald-100 p-3"><dt className="text-xs text-slate-600">Registro da assinatura eletrônica (Brasília)</dt><dd className="mt-1 font-bold text-emerald-900">{dateTime(view.signature.time)}</dd></div></dl>
  <div className="flex flex-wrap gap-2"><Badge tone="success">Assinatura eletrônica registrada</Badge><Badge tone="success">Declaração Gov.br arquivada</Badge></div>
  <p className="text-xs text-slate-600">{view.synthetic?'Este registro anterior não tem efeito de recebimento oficial.':'Os comprovantes e documentos permanecem disponíveis no seu link.'}</p>
  <button type="button" className={btn+' w-full sm:w-auto'} disabled={busy} onClick={onExit}><LogOut size={18}/> Concluir e sair</button>
 </section>;
}
function SessionClosed(){return <section data-testid="receipt-session-closed" className="rounded-2xl border border-emerald-200 bg-white p-6 text-center shadow-sm space-y-3"><CheckCircle2 aria-hidden className="mx-auto size-14 text-emerald-600"/><h2 className="text-2xl font-black text-emerald-900">Sessão encerrada</h2><p className="text-slate-700">Seu registro e a declaração permanecem arquivados no Emprovex. Você já pode fechar esta página.</p></section>;}
export default function SignReceipt(){
 const [token,setToken]=useState(''),[code,setCode]=useState(''),[codeInput,setCodeInput]=useState(''),[verification,setVerification]=useState<Verification|null>(null),[publicLoading,setPublicLoading]=useState(false),[user,setUser]=useState<User|null>(null),[view,setView]=useState<View|null>(null),[checked,setChecked]=useState(false),[decisions,setDecisions]=useState<Decision[]>([]),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),[drawing,setDrawing]=useState<Point[][]>([]),[hashCheck,setHashCheck]=useState('');
 const canvas=useRef<HTMLCanvasElement|null>(null),current=useRef<Point[]|null>(null);
 const [progress,setProgress]=useState(''),[commitUncertain,setCommitUncertain]=useState(false),[exited,setExited]=useState(false);
 const lock=useRef(false);
 const auxiliaryRef=useRef(0);
 const [auxiliaryProgress,setAuxiliaryProgress]=useState('');
 useEffect(()=>()=>{auxiliaryRef.current++;},[]);
 const completed=!!view?.signature&&archiveReceived(view.signature.govStatus);
 useEffect(()=>{if(completed){const card=document.getElementById('receipt-complete');card?.focus({preventScroll:true});card?.scrollIntoView({block:'start'});}},[completed]);
 const canSign=!!view&&/^[a-f0-9]{64}$/.test(view.manifestHash)&&checked&&validDrawing(drawing)&&decisions.length===view.documents.length&&decisions.every(d=>d.result==='confirmed'||d.note.trim());
 useEffect(()=>{function readFragment(){auxiliaryRef.current++;setAuxiliaryProgress('');const fragment=window.location.hash.slice(1),queryCode=new URLSearchParams(window.location.search).get('verify');if(fragment.startsWith('verify=')||queryCode){const value=(fragment.startsWith('verify=')?fragment.slice(7):queryCode||'').trim().toLowerCase();setCode(value);setCodeInput(value);setToken('');}else{setCode('');setCodeInput('');setToken(fragment);}}readFragment();window.addEventListener('hashchange',readFragment);return()=>window.removeEventListener('hashchange',readFragment);},[]);
 useEffect(()=>{if(!code)return;let active=true;setVerification(null);setHashCheck('');setMessage('');setPublicLoading(true);void verifyPublicReceipt(code).then(record=>{if(active)setVerification(record);}).catch(e=>{if(active)setMessage(e instanceof Error?e.message:'Registro indisponível.');}).finally(()=>{if(active)setPublicLoading(false);});return()=>{active=false;};},[code]);
 useEffect(()=>{const c=canvas.current,ctx=c?.getContext('2d');if(!c||!ctx)return;ctx.clearRect(0,0,c.width,c.height);ctx.lineWidth=3;ctx.lineCap='round';ctx.strokeStyle='#102f4c';for(const s of drawing){ctx.beginPath();s.forEach(([x,y],i)=>i?ctx.lineTo(x*c.width/1000,y*c.height/1000):ctx.moveTo(x*c.width/1000,y*c.height/1000));ctx.stroke();}},[drawing]);
 async function run(fn:()=>Promise<unknown>,label='Aguarde, preparando a operação…'){
  if(lock.current)return;lock.current=true;setBusy(true);setProgress(label);setMessage('');
  try{await fn();}catch(e){setMessage(e instanceof Error?e.message:'Não foi possível concluir.');}
  finally{lock.current=false;setBusy(false);setProgress('');}
 }
 async function login(){const app=getApps().find(a=>a.name==='receipt-signing')||initializeApp(config,'receipt-signing');const auth=getAuth(app);await setPersistence(auth,inMemoryPersistence);const provider=new GoogleAuthProvider();provider.setCustomParameters({prompt:'select_account'});const result=await signInWithPopup(auth,provider);
  try{const data=await requestPilot(result.user,{action:'view',token},false,false,30000);setUser(result.user);setView(data);setDecisions(data.documents.map((d:{termId:string})=>({termId:d.termId,result:'confirmed',note:''})));}catch(e){await signOut(auth);throw new Error((e instanceof Error?e.message:'Acesso indisponível.')+' Confira se selecionou a mesma conta Google do convite. Se necessário, solicite novo link para a conta correta.');}

 }
 async function refreshMember(){if(!user)return;const latest:View=await requestPilot(user,{action:'view',token},false,false,30000);setView(latest);setCommitUncertain(false);return latest;}
 async function changeAccount(){auxiliaryRef.current++;setAuxiliaryProgress('');const app=getApps().find(a=>a.name==='receipt-signing');if(user&&app)await signOut(getAuth(app));setUser(null);setView(null);setDrawing([]);setDecisions([]);current.current=null;setChecked(false);setCommitUncertain(false);}
 async function finishAndExit(){if(!view?.signature||!archiveReceived(view.signature.govStatus))return;await changeAccount();setExited(true);window.scrollTo(0,0);}

 function point(e:PointerEvent<HTMLCanvasElement>):Point{const r=e.currentTarget.getBoundingClientRect();return [Math.min(1000,Math.max(0,Math.round((e.clientX-r.left)*1000/r.width))),Math.min(1000,Math.max(0,Math.round((e.clientY-r.top)*1000/r.height)))];}
 function begin(e:PointerEvent<HTMLCanvasElement>){if(busy||commitUncertain||drawing.length>=64)return;e.currentTarget.setPointerCapture(e.pointerId);const stroke=[point(e)];current.current=stroke;setDrawing(d=>[...d,stroke]);}
 function move(e:PointerEvent<HTMLCanvasElement>){if(busy||!current.current||drawing.reduce((n,s)=>n+s.length,0)>=4096)return;const stroke=[...current.current,point(e)];current.current=stroke;setDrawing(d=>[...d.slice(0,-1),stroke]);}
 function end(){if(current.current?.length===1)setDrawing(d=>d.slice(0,-1));current.current=null;}
 // Optional follow-up work must never hold the signature/declaration UI lock.
 // Each request persists its own result; an interrupted session can resume from
 // the existing "Comprovante e vias individuais" controls without signing again.
 async function finishAuxiliary(latest:View,actor:User){
  const generation=++auxiliaryRef.current;
  const active=()=>auxiliaryRef.current===generation&&window.location.hash.slice(1)===token;
  let pdfDone=latest.signature?.pdfStatus==='ready',receiptDone=latest.signature?.receiptStatus==='sent';
  const issues:string[]=[];
  const plan=planReceiptAuxiliary(latest);
  // The receipt describes committed signature evidence, not rendered PDFs.
  // Deliver it without waiting for N independent PDF updates.
  if(plan.sendReceipt){
   try{
    if(!active())return;
    setAuxiliaryProgress('Enviando comprovante em segundo plano…');
    await requestPilot(actor,{action:'send-receipt',token},false,false,45000);
    if(!active())return;receiptDone=true;
   }catch{issues.push('comprovante');}
  }
  // Intermediate signature sets need no bulk rendering: views/downloads can
  // refresh the individual PDF on demand. Final signature set is materialized once.
  if(plan.materializeFinal){
   try{
    if(!active())return;
    setAuxiliaryProgress('Atualizando vias individuais em segundo plano…');
    await finishConsolidatedPdfs(actor,{token},latest.documents.length,s=>{if(active())setAuxiliaryProgress(s);},active);
    if(!active())return;pdfDone=true;
   }catch{issues.push('vias individuais');}
  }
  if(active()){
   setAuxiliaryProgress(issues.length?'Pendência em '+issues.join(' e ')+'. Atualize ou conclua abaixo, sem assinar novamente.':'');
   setView(v=>v?.id===latest.id&&v.signature?{...v,signature:{...v.signature,...(pdfDone?{pdfStatus:'ready'}:{}),...(receiptDone?{receiptStatus:'sent'}:{})}}:v);
  }
 }
 async function afterSigning(latest:View,actor:User){
  setView(latest);setDrawing([]);setChecked(false);
  setMessage('Assinatura eletrônica registrada. Já pode baixar a declaração para assinar no Gov.br.');
  // Do not generate a second set of PDFs or wait for Gmail on the critical path.
  // The declaration is produced in the single authenticated download request.
  void finishAuxiliary(latest,actor);
 }
 async function downloadDeclaration(){
  if(!user||!view?.signature)return;
  await openPdf(user,{action:'declaration-download',token,prepare:true},'declaracao-individual.pdf');
  // A successful binary response proves the original has been durably prepared.
  setView(v=>v?.signature?{...v,signature:{...v.signature,declarationReady:true}}:v);
  setMessage('Declaração baixada. Agora, assine o PDF pelo Gov.br.');
 }
 async function recordConcordance(){
  if(!user||!view||!canSign||commitUncertain||view.signature)return;
  setProgress('Registrando sua assinatura eletrônica e vinculando aos documentos…');
  try{
   // The server verifies the linked Google identity, immutable manifest and exact declared evidence.
   await requestPilot(user,{action:'sign-google',token,manifestHash:view.manifestHash,declarationAccepted:checked,drawing,decisions},false,false,45000);
  }catch(error){
   // The response might be lost after a successful commit. Check the persisted state before retry.
   setProgress('Conferindo se o registro foi concluído…');
   const latest=await refreshMember().catch(()=>undefined);
   if(latest?.signature){await afterSigning(latest,user);return;}
   if(!latest){setCommitUncertain(true);throw new Error('Não foi possível confirmar o resultado. Atualize o estado da remessa antes de tentar novamente.');}
   throw error;
  }
  setProgress('Consultando o registro de assinatura eletrônica…');
  const latest=await refreshMember().catch(()=>undefined);
  if(!latest?.signature){setCommitUncertain(true);throw new Error('Registro enviado. Atualize o estado da remessa antes de prosseguir.');}
  await afterSigning(latest,user);
 }
 async function upload(file:File){
  if(!user)return;
  if(!view?.signature?.declarationReady){setProgress('Preparando sua declaração individual…');await requestPilot(user,{action:'declaration-generate',token},false,false,45000);}
  setProgress('Conferindo e arquivando o PDF assinado…');
  try{await requestPilot(user,{action:'declaration-upload',token,base64:await readUpload(file)},false,false,90000);}
  catch(error){const latest=await refreshMember().catch(()=>undefined);if(!archiveReceived(latest?.signature?.govStatus))throw error;}
  await refreshMember();setMessage('Declaração assinada arquivada com sucesso. Nenhuma conferência manual adicional é necessária.');
 }
 async function compareCopy(file:File){
  if(!verification?.archiveHash)return;
  if(file.size>20*1024*1024){setHashCheck('O arquivo excede 20 MiB.');return;}
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('');
  setHashCheck(hash===verification.archiveHash?'O arquivo confere exatamente com a declaração arquivada.':'O arquivo selecionado não é a mesma declaração arquivada.');
 }
 const publicMode=!!code||!token;
 return <main className="min-h-screen bg-slate-100 p-3 text-slate-900 sm:p-6"><div className="mx-auto max-w-3xl space-y-4">
 <header className={hero}><p className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[.18em] text-blue-200"><ClipboardCheck size={18}/> EMPROVEX · Aprovisionamento</p><h1 className="mt-2 text-2xl font-black tracking-tight sm:text-3xl">{publicMode?'Verificação de assinatura':'Comissão de Recebimento'}</h1><p className="mt-1 text-sm text-blue-100">{publicMode?'Consulte a autenticidade de um registro pelo seu código, sem entrar em uma conta.':'Confira os documentos, registre sua assinatura eletrônica e confirme uma única declaração pelo Gov.br.'}</p>{!publicMode&&<span className="mt-3 inline-flex rounded-full border border-amber-200/40 bg-amber-100/15 px-3 py-1 text-xs font-semibold text-amber-100">Piloto do fundador · sem efeitos oficiais</span>}</header>
 {message&&<p role="status" className="sticky top-2 z-10 flex items-start gap-2 rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm text-[#071b39]"><AlertCircle aria-hidden className="size-4 shrink-0 mt-0.5"/><span>{message}</span></p>}
 {busy&&progress&&<div className="sticky top-2 z-20 shadow-sm rounded-xl"><Progress text={progress}/></div>}
 {exited?<SessionClosed/>:publicMode?<section className={panel}>
  <SectionTitle eyebrow="Consulta pública" title="Autenticidade do registro" description="A consulta não requer Google, Gov.br nem senha."/>
  <form className="flex flex-col gap-2 sm:flex-row" onSubmit={e=>{e.preventDefault();const entered=codeInput.trim().toLowerCase();if(entered===code){void run(async()=>setVerification(await verifyPublicReceipt(entered)));}else window.location.hash='verify='+entered;}}>
    <input aria-label="Código de verificação" className={field} value={codeInput} onChange={e=>setCodeInput(e.target.value)} placeholder="Código de verificação (64 caracteres)" autoCapitalize="off" autoCorrect="off" spellCheck={false}/><button className={btn} disabled={busy||publicLoading||!/^[a-f0-9]{64}$/i.test(codeInput.trim())}><ShieldCheck size={18}/> Verificar</button>
  </form>
  {publicLoading&&<Progress text="Consultando autenticidade do registro…"/>}
  {verification&&<div className="space-y-4" data-testid="public-receipt-verification">
   <div className="flex flex-wrap gap-2"><Badge tone={verification.revoked||verification.superseded?'danger':'success'}>{verification.revoked?'Registro revogado':verification.superseded?'Versão substituída':'Registro localizado e íntegro'}</Badge><GovStatus status={verification.govStatus}/>{verification.synthetic&&<Badge tone="neutral">Homologação sem efeito oficial</Badge>}</div>
   <div className="rounded-xl border border-slate-200 bg-slate-50 p-4"><p className="text-xs font-bold uppercase tracking-wider text-slate-500">Signatário</p><p className="mt-1 text-xl font-black text-[#0b1c30]">{verification.name}</p><p className="text-sm text-slate-700">{verification.role}</p><dl className="mt-4 grid gap-3 sm:grid-cols-2 text-sm"><div><dt className="text-xs text-slate-500">Data e horário de Brasília</dt><dd className="font-semibold">{dateTime(verification.time)}</dd></div><div><dt className="text-xs text-slate-500">Método</dt><dd className="font-semibold">{verification.method}</dd></div><div><dt className="text-xs text-slate-500">Resultado</dt><dd className="font-semibold">{resultLabels[verification.outcome]||'Registrado'}</dd></div><div><dt className="text-xs text-slate-500">Versão</dt><dd className="font-semibold">{verification.version}</dd></div></dl></div>
   <details className="rounded-xl border border-slate-200 p-3"><summary className="cursor-pointer font-semibold text-sm text-[#00288e]">Identificadores de integridade do documento</summary><dl className="mt-3 space-y-3 text-xs"><div><dt className="font-bold">Código de verificação</dt><dd className="break-all font-mono">{verification.code}</dd></div><div><dt className="font-bold">SHA-256 do termo original</dt><dd className="break-all font-mono">{verification.termHash}</dd></div>{verification.archiveHash&&<div><dt className="font-bold">SHA-256 da declaração assinada</dt><dd className="break-all font-mono">{verification.archiveHash}</dd></div>}</dl></details>
   {verification.govStatus==='archived'&&<p className="text-xs text-slate-600">{verification.validationMethod==='gov-direct-chain-integrity'?'Integridade, nome e cadeia Gov.br conferidos localmente. A revogação do certificado não foi consultada; para conferência independente, utilize o PDF original no VALIDAR.':'A declaração foi recebida e passou pela conferência criptográfica local. Isso não equivale à certificação de confiança ou identidade pelo ITI.'}</p>}
   {verification.archiveHash&&!verification.revoked&&!verification.superseded&&<section className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 space-y-3"><p className="font-bold text-emerald-900">Declaração individual assinada pelo Gov.br</p><p className="text-sm text-slate-700">Acesse o PDF original arquivado, referente ao signatário e à remessa desta assinatura. O arquivo preserva a assinatura eletrônica e pode ser conferido no portal VALIDAR.</p><div className="grid gap-2 sm:flex sm:flex-wrap"><button type="button" className={btn} disabled={busy} onClick={()=>run(()=>publicDeclarationPdf(verification.code),'Abrindo a declaração assinada…')}><FileText size={18}/> Visualizar declaração assinada</button><button type="button" className={secondary} disabled={busy} onClick={()=>run(()=>publicDeclarationPdf(verification.code,true),'Baixando a declaração assinada…')}><Download size={18}/> Baixar declaração assinada</button></div></section>}
   {!verification.archiveHash&&!verification.revoked&&!verification.superseded&&<p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Declaração Gov.br pendente. Este mesmo código permitirá abrir o PDF quando a declaração assinada for arquivada.</p>}
   {verification.archiveHash&&<div className="rounded-xl border border-slate-200 p-3 space-y-2"><p className="font-semibold text-sm">Conferir uma cópia da declaração</p><p className="text-xs text-slate-600">Se você possui o PDF assinado, selecione-o para comparar a integridade. O arquivo permanece no seu dispositivo.</p><input type="file" aria-label="Comparar cópia do PDF" accept="application/pdf" className={field} onChange={e=>{const file=e.target.files?.[0];if(file)void compareCopy(file).catch(()=>setHashCheck('Não foi possível comparar o arquivo.'));}}/>{hashCheck&&<p role="status" className="text-sm font-semibold">{hashCheck}</p>}</div>}
   <p className="text-xs text-slate-500">A consulta é pública apenas pelo código individual. As notas fiscais, demais documentos e dados de autenticação permanecem protegidos.</p>
  </div>}
 </section>:!view?<section className={panel}><SectionTitle eyebrow="Acesso individual" title="Entre para conferir a remessa" description="Use a conta Google vinculada ao convite. Não é necessário usar a conta do Aprovisionamento."/><button className={btn+' w-full'} disabled={busy||!/^[A-Za-z0-9_-]{43}$/.test(token)} onClick={()=>run(login,'Conectando à sua conta Google…')}><KeyRound size={18}/> Entrar com Google</button></section>:<>
 <section className={panel}>
  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm"><span className="min-w-0 break-all text-slate-600">Conta vinculada: <strong className="text-[#071b39]">{user?.email}</strong></span><button type="button" className={secondary} disabled={busy} onClick={()=>run(changeAccount,'Encerrando a sessão…')}><LogOut size={16}/> Trocar conta</button></div>
  {!view.synthetic&&<div className="rounded-xl border border-blue-100 bg-blue-50 p-3 text-sm text-[#00288e]"><strong>{view.members?.find(m=>m.memberId===view.memberId)?.name}</strong> · {view.members?.find(m=>m.memberId===view.memberId)?.role}</div>}
  {view.realInvoiceTest && <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-sm text-amber-900"><strong>Homologação com documentos reais — sem efeito oficial</strong><p>{view.members?.find(m=>m.memberId===view.memberId)?.name} · {view.members?.find(m=>m.memberId===view.memberId)?.role}</p><p>O fundador registra assinatura eletrônica em seu próprio nome para testar um campo. Nenhum membro real é representado.</p></div>}
  <div className="flex flex-wrap items-center justify-between gap-2"><SectionTitle eyebrow="01 · Conferir" title={view.documents.length+' documento(s) da remessa'} description="Abra os PDFs quando quiser consultar os detalhes."/><Badge tone={view.signature?'success':'pending'}>{view.signature?'Assinatura eletrônica registrada':'Aguardando assinatura eletrônica'}</Badge></div>
  {view.documents.map((d,i)=><article key={d.termId} className="rounded-xl border border-slate-200 p-3 sm:p-4 space-y-3"><div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-black text-[#0b1c30]">NF {d.snapshot.nf} · NE {d.snapshot.ne}</p><p className="text-sm text-slate-600">{d.snapshot.supplier} · {d.snapshot.date}</p></div><span className="font-bold tabular-nums text-[#00288e]">{money(d.snapshot.total)}</span></div>
   <details><summary className="flex items-center gap-1 cursor-pointer text-sm font-semibold text-slate-600"><ChevronDown size={14}/> Itens da nota ({d.snapshot.items.length})</summary><ul className="mt-2 text-sm list-disc pl-5">{d.snapshot.items.map((item,j)=><li key={j}>{item.description} — {item.quantity} {item.unit}</li>)}</ul></details>
   <div className="grid grid-cols-1 gap-2 sm:flex sm:flex-wrap"><button className={secondary} disabled={busy} onClick={()=>run(()=>openPdf(user!,{action:'pdf',token,termId:d.termId,kind:'original'},'original.pdf'),'Baixando a nota original…')}><FileText size={16}/> Nota original</button><button className={secondary} disabled={busy} onClick={()=>run(()=>viewPdf(user!,{action:'pdf',token,termId:d.termId,kind:'term'}),'Abrindo o consolidado…')}><FileText size={16}/> Consolidado</button>{view.signature&&<button className={secondary} disabled={busy} onClick={()=>run(()=>viewPdf(user!,{action:'pdf',token,termId:d.termId,kind:'signed'}),'Abrindo a via assinada…')}><FileSignature size={16}/> Via assinada</button>}</div>{view.signature?.keys[i]&&<a className={secondary} href={verificationUrl(view.signature.keys[i])} target="_blank" rel="noreferrer"><ShieldCheck size={16}/> Verificar assinatura</a>}
   {!view.signature&&<><label className="block text-sm font-semibold">Resultado<select className={field} disabled={busy||commitUncertain} value={decisions[i]?.result} onChange={e=>setDecisions(old=>old.map((x,j)=>i===j?{...x,result:e.target.value,note:''}:x))}><option value="confirmed">Recebido conforme</option><option value="reservation">Com ressalva</option><option value="returned">Devolver</option></select></label>{decisions[i]?.result!=='confirmed'&&<textarea className={field} disabled={busy||commitUncertain} aria-label="Ressalva ou motivo" placeholder="Informe a divergência" maxLength={500} value={decisions[i]?.note||''} onChange={e=>setDecisions(old=>old.map((x,j)=>i===j?{...x,note:e.target.value}:x))}/>}</>}
  </article>)}
 </section>
 {view.signature?<section className={panel} data-testid="receipt-declaration"><CompletionCard view={view} busy={busy} onExit={()=>run(finishAndExit,'Encerrando sua sessão…')}/><div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4"><p className="flex gap-2 items-center font-bold text-emerald-800"><CheckCircle2 size={20}/> Assinatura eletrônica registrada no Emprovex</p><p className="mt-1 text-xs text-emerald-800">{dateTime(view.signature.time)} · horário de Brasília</p></div>
  <div className="flex flex-wrap items-center justify-between gap-2"><SectionTitle eyebrow="03 · Declaração individual" title="Confirmar pelo Gov.br" description="Uma única declaração para todos os documentos desta remessa."/><button className={secondary} disabled={busy} onClick={()=>run(refreshMember,'Atualizando o estado da declaração…')}><RefreshCw size={15}/> Atualizar</button></div><GovStatus status={view.signature.govStatus}/>
  {archiveReceived(view.signature.govStatus)?<div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 space-y-3"><p className="font-semibold text-emerald-800">Tudo certo, a declaração foi arquivada.</p><button className={secondary} disabled={busy} onClick={()=>run(()=>openPdf(user!,{action:'declaration-download',token,archived:true},'declaracao-gov-assinada.pdf'))}><Download size={16}/> Baixar a declaração assinada</button></div>:<div className="space-y-3">
   <div className="rounded-xl border border-slate-200 p-3 space-y-2"><p className="font-bold">1. Baixe sua declaração</p><p className="text-sm text-slate-600">Salve o PDF no celular ou computador.</p><button className={btn+' w-full sm:w-auto'} disabled={busy} onClick={()=>run(downloadDeclaration,'Preparando e baixando o PDF da declaração…')}><Download size={18}/> Baixar PDF para assinar</button></div>
   <div className="rounded-xl border border-slate-200 p-3 space-y-2"><p className="font-bold">2. Assine no Gov.br</p><p className="text-sm text-slate-600">Abra o assinador oficial, envie o PDF e baixe o arquivo assinado. Não use a opção de imprimir para salvar.</p><a href="https://assinador.iti.br/" target="_blank" rel="noreferrer" className={secondary}><ExternalLink size={16}/> Abrir assinador Gov.br</a></div>
   <div className="rounded-xl border border-slate-200 p-3 space-y-2"><p className="font-bold">3. Envie o PDF assinado</p><p className="text-sm text-slate-600">Selecione o arquivo devolvido pelo Gov.br. O Emprovex confere e arquiva automaticamente.</p><label className={btn+' cursor-pointer w-full sm:w-auto '+(busy?'opacity-50':'')}><Upload size={18}/> Escolher PDF assinado<input aria-label="Enviar declaração assinada" className="sr-only" type="file" accept="application/pdf,.pdf" disabled={busy} onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void run(()=>upload(file));}}/></label></div>
   <p className="rounded-xl bg-slate-100 p-3 text-sm text-slate-700">Se precisar de ajuda, o operador do Aprovisionamento pode anexar o PDF assinado por você. A assinatura eletrônica já registrada no Emprovex será preservada.</p>
  </div>}
  <details className="rounded-xl border border-slate-200 p-3"><summary className="cursor-pointer text-sm font-semibold">Comprovante e vias individuais</summary>{auxiliaryProgress&&<p role="status" className="mt-2 text-xs text-slate-600">{auxiliaryProgress}</p>}<p className="mt-2 text-sm">Comprovante: {view.signature.receiptStatus==='sent'?'enviado':view.signature.receiptStatus==='pending'?'pendente':view.signature.receiptStatus==='unavailable'?'disponível no sistema; envio por e-mail institucional indisponível':view.signature.receiptStatus}</p>{view.signature.pdfStatus!=='ready'&&<button className={secondary} disabled={busy||auxiliaryProgress.startsWith('Atualizando')||auxiliaryProgress.startsWith('Enviando')} onClick={()=>run(async()=>{await finishConsolidatedPdfs(user!,{token},view.documents.length,setMessage);await refreshMember();})}>Concluir vias</button>}{view.signature.receiptStatus==='pending'&&<button className={secondary} disabled={busy||auxiliaryProgress.startsWith('Atualizando')||auxiliaryProgress.startsWith('Enviando')} onClick={()=>run(async()=>{await requestPilot(user!,{action:'send-receipt',token});await refreshMember();})}>Enviar comprovante</button>}</details>
 </section>:<section className={panel}>
 <SectionTitle eyebrow="02 · Assinar" title="Registre sua assinatura eletrônica" description="Confira os resultados, confirme a declaração e desenhe sua assinatura. A conta Google vinculada ao convite já está autenticada."/>
 <label className="flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm"><input className="mt-1 size-5 shrink-0" type="checkbox" checked={checked} disabled={busy||commitUncertain} onChange={e=>setChecked(e.target.checked)}/><span>{view.declaration}</span></label>
 <p className="font-semibold">Desenhe sua assinatura</p><canvas ref={canvas} width={640} height={220} className="w-full border-2 border-dashed border-blue-200 rounded-xl bg-[#f8f9ff] touch-none cursor-crosshair" aria-label="Área para desenhar a assinatura" onPointerDown={begin} onPointerMove={move} onPointerUp={end} onPointerCancel={end}/>
 <button className={secondary} disabled={busy||commitUncertain} onClick={()=>{setDrawing([]);current.current=null;}}>Limpar e redesenhar</button>
 {commitUncertain?<button type="button" className={btn+' w-full'} disabled={busy} onClick={()=>run(async()=>{const latest=await refreshMember();if(latest?.signature)setMessage('Assinatura eletrônica já registrada. Confira a declaração abaixo.');else setMessage('Nenhuma assinatura eletrônica registrada até o momento. Você pode tentar novamente.');},'Conferindo o registro da remessa…')}><RefreshCw size={18}/> Atualizar estado da assinatura</button>:<>
 <button data-testid="receipt-sign-submit" type="button" className={btn+' w-full'} disabled={busy||!canSign} onClick={()=>run(recordConcordance,'Registrando sua assinatura eletrônica…')}>{busy?<LoaderCircle aria-hidden size={20} className="animate-spin motion-reduce:animate-none"/>:<FileSignature size={20}/>} {busy?'Registrando assinatura eletrônica…':'Registrar assinatura eletrônica'}</button>
 {!view.manifestHash&&<p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">A remessa precisa ser atualizada para usar o novo fluxo. Recarregue a página e entre na conta Google novamente.</p>}
 </>}
 <p className="text-xs text-slate-600">{view.synthetic?'Este registro de homologação não tem efeito oficial.':'A assinatura eletrônica utiliza sua conta Google autenticada e seu desenho. Finalize assinando a declaração individual no Gov.br.'}</p></section>}</>}
 </div></main>;
}
