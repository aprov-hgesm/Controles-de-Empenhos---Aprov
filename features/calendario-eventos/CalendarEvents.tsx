'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { auth } from '@/lib/firebase';
import { CalendarDays, Plus, ChevronLeft, ChevronRight, AlertCircle, Check, Clock, History, MapPin, Users, RefreshCw, ClipboardList, PackageCheck, CheckCircle2, Pencil, Printer } from 'lucide-react';
import type { User } from 'firebase/auth';
import { sections, eventStates, orderStates, localClock, addDays, weekStart, readiness, done, closed, isOrder, blankEvent, blankTask, duplicate, reschedule, validate, pending, conflict, type EventData, type EventRecord, type Task, type Section } from './domain';

const field='w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800';
const button='inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-[#00288e] transition-colors hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-50';
const primary=button+' !bg-[#00288e] !text-white';
const card='min-w-0 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-sm sm:p-5';
const dateText=(d:string)=>d.slice(0,10).split('-').reverse().join('/');
function Label({name,children}:{name:string;children:React.ReactNode}){return <label className="block min-w-0 space-y-1"><span className="text-xs font-semibold text-slate-600">{name}</span>{children}</label>;}
function Input({name,value,onChange,type='text',required=false}:{name:string;value:string;onChange:(s:string)=>void;type?:string;required?:boolean}){return <Label name={name}><input className={field} type={type} value={value} required={required} onChange={e=>onChange(e.target.value)}/></Label>;}
function Select({name,value,onChange,options}:{name:string;value:string;onChange:(s:string)=>void;options:readonly string[]}){return <Label name={name}><select className={field} value={value} onChange={e=>onChange(e.target.value)}>{options.map(s=><option key={s} value={s}>{s||'Não informado'}</option>)}</select></Label>;}
function unpack(e:EventRecord):EventData {const {id,revision,...data}=e;return data;}
// The native modal occupies the browser top layer, outside the shell stacking
// context. The quick navigation cannot intercept taps, and focus stays in the form.
function CalendarDialog({children,busy,onClose,label='Cadastro de evento'}:{children:ReactNode;busy:boolean;onClose:()=>void;label?:string}){
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const dialog=ref.current;
    if(!dialog)return;
    const previousOverflow=document.body.style.overflow;
    document.body.style.overflow='hidden';
    if(!dialog.open)dialog.showModal();
    return ()=>{if(dialog.open)dialog.close();document.body.style.overflow=previousOverflow;};
  },[]);
  return createPortal(<dialog ref={ref} aria-label={label} aria-modal="true"
    className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none overflow-y-auto overscroll-contain border-0 bg-transparent p-0 backdrop:bg-slate-950/60"
    onCancel={e=>{e.preventDefault();if(!busy)onClose();}}>
    <div className="flex min-h-full items-start justify-center p-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-8">{children}</div>
  </dialog>,document.body);
}
export function CalendarEvents({user}:{user:User}){
  const [now,setNow]=useState(()=>localClock());
  const [day,setDay]=useState(()=>localClock().slice(0,10));
  const [view,setView]=useState<'Semana'|'Mês'|'Lista'>(()=>typeof window!=='undefined'&&window.matchMedia('(max-width: 639px)').matches?'Lista':'Mês');
  const [events,setEvents]=useState<EventRecord[]>([]);
  const [ready,setReady]=useState(false);
  const [loading,setLoading]=useState(true);
  const [refreshKey,setRefreshKey]=useState(0);
  const covered=useRef(new Set<string>());
  const activeLoaded=useRef(false);
  const supplierLoaded=useRef(false);
  const historyCache=useRef(new Map<string,string[]>());
  const historyView=useRef('');
  const historyInFlight=useRef(new Set<string>());
  const sessionGeneration=useRef(0);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [guideBusy,setGuideBusy]=useState(false);
  const [guideError,setGuideError]=useState('');
  const [draft,setDraft]=useState<EventData|null>(null);
  const [editing,setEditing]=useState<EventRecord|null>(null);
  const [attention,setAttention]=useState<'all'|'pending'|'late'>('all');
  const [responsible,setResponsible]=useState('');
  const [status,setStatus]=useState('');
  const [suppliers,setSuppliers]=useState<string[]>([]);
  const [history,setHistory]=useState<string[]|null>(null);
  const [warnClose,setWarnClose]=useState(false);
  useEffect(()=>{
    const tick=()=>setNow(localClock());
    const timer=setInterval(tick,60000);
    document.addEventListener('visibilitychange',tick);
    return ()=>{clearInterval(timer);document.removeEventListener('visibilitychange',tick);};
  },[]);
  // One 42-day window covers week, list and month views. Only previously
  // unloaded dates are requested; active events outside the window keep the
  // operational dashboard complete. All state is scoped to this mounted user.
  const monthStart=weekStart(day.slice(0,7)+'-01');
  const monthEnd=addDays(monthStart,41);
  async function calendarRead(params:Record<string,string>,signal?:AbortSignal){
    const token=await user.getIdToken();
    if(auth.currentUser?.uid!==user.uid)throw new Error('Sessão alterada.');
    const result=await fetch('/api/calendario-eventos?'+new URLSearchParams(params),{headers:{Authorization:'Bearer '+token},cache:'no-store',signal});
    const data=await result.json();
    if(auth.currentUser?.uid!==user.uid)throw new Error('Sessão alterada.');
    if(!result.ok||data.ok!==true)throw Object.assign(new Error(data.erro||'Não foi possível consultar a agenda.'),{status:result.status});
    return data;
  }
  function mergeEvents(rows:EventRecord[]){
    setEvents(previous=>{
      const map=new Map(previous.map(e=>[e.id,e]));
      for(const e of rows)if(!map.has(e.id)||map.get(e.id)!.revision<=e.revision)map.set(e.id,e);
      return [...map.values()];
    });
  }
  function clearCache(){
    sessionGeneration.current++;
    covered.current.clear();activeLoaded.current=false;supplierLoaded.current=false;historyCache.current.clear();
    historyView.current='';historyInFlight.current.clear();
    setSuppliers([]);setEvents([]);setReady(false);setLoading(true);setHistory(null);setDraft(null);setEditing(null);
  }
  function refresh(){
    if(busy||loading)return;
    clearCache();setError('');setRefreshKey(k=>k+1);
  }
  useEffect(()=>{
    const controller=new AbortController();
    const generation=sessionGeneration.current;
    const dates=Array.from({length:42},(_,i)=>addDays(monthStart,i));
    const spans:{from:string;to:string}[]=[];
    for(const date of dates){
      if(covered.current.has(date))continue;
      const last=spans[spans.length-1];
      if(last&&addDays(last.to,1)===date)last.to=date;else spans.push({from:date,to:date});
    }
    if(!spans.length&&activeLoaded.current){setReady(true);setLoading(false);return;}
    setLoading(true);setError('');
    void (async()=>{
      try{
        for(const span of spans.length?spans:[{from:monthStart,to:monthEnd}]){
          const includeActive=!activeLoaded.current;
          const data=await calendarRead({mode:'range',...span,active:includeActive?'1':'0'},controller.signal);
          if(controller.signal.aborted||generation!==sessionGeneration.current)return;
          mergeEvents(data.events);
          for(let d=span.from;d<=span.to;d=addDays(d,1))covered.current.add(d);
          if(includeActive)activeLoaded.current=true;
        }
        setReady(true);setLoading(false);
      }catch(e){
        if(controller.signal.aborted||generation!==sessionGeneration.current)return;
        if([401,403].includes(Number((e as {status?:number})?.status)))clearCache();
        setReady(false);setLoading(false);setError(e instanceof Error?e.message:'Não foi possível acessar a agenda.');
      }
    })();
    return ()=>controller.abort();
  },[user.uid,monthStart,monthEnd,refreshKey]);
  const needsSuppliers=!!draft?.tasks.some(isOrder);
  useEffect(()=>{
    if(!needsSuppliers||supplierLoaded.current)return;
    const controller=new AbortController();
    const generation=sessionGeneration.current;
    void calendarRead({mode:'suppliers'},controller.signal).then(data=>{
      if(!controller.signal.aborted&&generation===sessionGeneration.current){setSuppliers(data.suppliers);supplierLoaded.current=true;}
    }).catch(e=>{
      if(!controller.signal.aborted&&generation===sessionGeneration.current&&[401,403].includes(Number(e?.status))){
        clearCache();setLoading(false);setError('Sessão sem acesso à agenda.');
      }
    });
    return ()=>controller.abort();
  },[needsSuppliers,user.uid,refreshKey]);
  async function loadHistory(event:EventRecord){
    const key=event.id+':'+event.revision;
    const cached=historyCache.current.get(key);
    if(cached){setHistory(cached);return;}
    if(historyInFlight.current.has(key))return;
    historyInFlight.current.add(key);
    const generation=sessionGeneration.current;
    try{
      const data=await calendarRead({mode:'history',id:event.id});
      if(generation!==sessionGeneration.current)return;
      const lines:string[]=data.history.map((d:{revision:number;payload:EventData})=>'Versão '+d.revision+' · '+d.payload.status+' · '+dateText(d.payload.date)+' · '+d.payload.title);
      historyCache.current.set(key,lines);
      if(historyView.current===key)setHistory(lines);
    }catch(e){
      if(generation!==sessionGeneration.current)return;
      if([401,403].includes(Number((e as {status?:number})?.status))){clearCache();setLoading(false);setError('Sessão sem acesso à agenda.');}
      else if(historyView.current===key)setError('Não foi possível consultar o histórico.');
    }finally{historyInFlight.current.delete(key);}
  }
  const lateIds=new Set(pending(events,now).filter(p=>p.bucket==='Atrasadas').map(p=>p.event.id));
  const filtered=events.filter(e=>(attention==='all'||(attention==='pending'&&!closed(e)&&e.tasks.some(t=>!done(t)))||(attention==='late'&&lateIds.has(e.id)))&&(!status||e.status===status)&&(!responsible||e.coordinator.toLowerCase().includes(responsible.toLowerCase())||e.tasks.some(t=>t.responsible.toLowerCase().includes(responsible.toLowerCase()))));
  const start=view==='Semana'?weekStart(day):monthStart;
  const days=Array.from({length:view==='Semana'?7:42},(_,i)=>addDays(start,i));
  const month=day.slice(0,7);
  const monthTitle=new Intl.DateTimeFormat('pt-BR',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(month+'-01T12:00:00Z'));
  const sortEvents=(rows:EventRecord[])=>[...rows].sort((a,b)=>(a.date+(a.start||'99')+a.title).localeCompare(b.date+(b.start||'99')+b.title));
  const monthEvents=sortEvents(events.filter(e=>e.date.slice(0,7)===month));
  const monthFiltered=sortEvents(filtered.filter(e=>e.date.slice(0,7)===month));
  const visible=view==='Semana'?sortEvents(filtered.filter(e=>e.date>=start&&e.date<=days[6])):monthFiltered;
  const byDay=new Map<string,EventRecord[]>();
  for(const e of sortEvents(filtered)){const rows=byDay.get(e.date)||[];rows.push(e);byDay.set(e.date,rows);}
  const dayEvents=byDay.get(day)||[];
  const obligations=pending(filtered,now).filter(p=>!responsible||p.task.responsible.toLowerCase().includes(responsible.toLowerCase())||p.event.coordinator.toLowerCase().includes(responsible.toLowerCase()));
  const upcoming=sortEvents(filtered.filter(e=>!closed(e)&&e.date>=now.slice(0,10))).slice(0,5);
  const selected=editing;
  const editAnchor=useRef<HTMLDivElement>(null);
  const monthPending=monthEvents.filter(e=>!closed(e)).flatMap(e=>e.tasks.filter(t=>!done(t)));
  const globalObligations=pending(events,now);
  const monthLate=monthEvents.filter(e=>lateIds.has(e.id)).length;
  const selectedLateTasks=new Set(selected?pending([selected],now).filter(p=>p.bucket==='Atrasadas').map(p=>p.task.id):[]);
  function open(e:EventRecord){setGuideError('');historyView.current=e.id+':'+e.revision;setEditing(e);setDraft(unpack(e));setHistory(null);setError('');setWarnClose(false);}
  function create(date:string){setGuideError('');historyView.current='';setEditing(null);setDraft(blankEvent(date));setHistory(null);setError('');setWarnClose(false);}
  async function downloadGuide(event:EventRecord){
    if(guideBusy||busy||loading||!ready||auth.currentUser?.uid!==user.uid)return;
    const generation=sessionGeneration.current;
    setGuideBusy(true);setGuideError('');
    try{
      const {buildEventGuide,eventGuideFilename}=await import('./buildEventGuide');
      if(generation!==sessionGeneration.current||auth.currentUser?.uid!==user.uid)return;
      const issuedAt=localClock();
      const pdf=buildEventGuide({event,issuedAt,readyAt:readiness(event),obligations:pending([event],issuedAt),completedIds:event.tasks.filter(done).map(t=>t.id),sectionNames:sections});
      pdf.save(eventGuideFilename(event));
    }catch{if(generation===sessionGeneration.current)setGuideError('Não foi possível gerar a guia. Tente novamente.');}
    finally{setGuideBusy(false);}
  }
  function patch<K extends keyof EventData>(key:K,value:EventData[K]){setDraft(d=>d?{...d,[key]:value}:d);setWarnClose(false);}
  function taskPatch(id:string,key:keyof Task,value:string|boolean){setDraft(d=>d?{...d,tasks:d.tasks.map(t=>t.id===id?{...t,[key]:value}:t)}:d);}
  async function save(value:EventData,prior:EventRecord|null,closeConfirmed=false){
    if(busy||loading||auth.currentUser?.uid!==user.uid)return;
    const next=prior?reschedule(prior,value):value;
    const invalid=validate(next,prior||undefined);
    if(invalid){setError(invalid);return;}
    if(next.status==='Concluído'&&prior?.status!=='Concluído'&&next.tasks.some(t=>!done(t))&&!closeConfirmed){setWarnClose(true);return;}
    setBusy(true);setError('');
    try{
      const id=prior?.id||crypto.randomUUID();
      const token=await user.getIdToken();
      if(auth.currentUser?.uid!==user.uid)throw new Error('Sessão alterada.');
      const result=await fetch('/api/calendario-eventos',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify({id,revision:prior?.revision||0,payload:next,closeConfirmed})});
      const data=await result.json();
      if(!result.ok||data.ok!==true)throw Object.assign(new Error(data.erro||'Não foi possível salvar.'),{status:result.status});
      if(auth.currentUser?.uid!==user.uid)throw new Error('Sessão alterada.');
      mergeEvents([data.event]);
      setDraft(null);setEditing(null);setWarnClose(false);
    }catch(e){if([401,403].includes(Number((e as {status?:number})?.status))){clearCache();setLoading(false);}setError(e instanceof Error?e.message:'Não foi possível salvar.');}finally{setBusy(false);}
  }
  function complete(e:EventRecord,t:Task){const value=unpack(e);void save({...value,tasks:value.tasks.map(x=>x.id===t.id?{...x,status:isOrder(x)?(x.status==='Recebido'?'Conferido':x.status==='Confirmado'?'Recebido':x.status==='Solicitado'?'Confirmado':'Solicitado'):'Concluída'}:x)},e);}
  function move(n:number){if(view==='Semana')setDay(addDays(day,n*7));else{const d=new Date(day.slice(0,7)+'-01T12:00:00Z');d.setUTCMonth(d.getUTCMonth()+n);setDay(d.toISOString().slice(0,10));}}
  const tone=(e:EventRecord)=>e.status==='Cancelado'?'border-slate-200 bg-slate-50 text-slate-600':e.status==='Concluído'?'border-emerald-200 bg-emerald-50 text-emerald-800':lateIds.has(e.id)?'border-rose-200 bg-rose-50 text-rose-800':e.status==='Em execução'?'border-amber-200 bg-amber-50 text-amber-900':'border-blue-200 bg-blue-50 text-[#00288e]';
  function tile(e:EventRecord,compact=false){
    const count=e.tasks.filter(t=>!done(t)).length;
    return <button key={e.id} onClick={()=>open(e)} aria-label={compact?e.title+' · '+(e.start||'Horário a definir')+(!e.start?' · Prontidão até 08h':'')+' · '+e.status:undefined} className={'block w-full min-w-0 rounded-lg border text-left transition-colors hover:border-blue-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 '+(compact?'px-2 py-1.5 text-xs '+tone(e):'border-slate-200 bg-white px-3 py-3 text-sm hover:bg-slate-50')}>
      <strong className={'block break-words '+(compact?'line-clamp-2 leading-tight':'text-[#0b1c30]')}>{e.title}</strong>
      <span className={'block text-xs '+(compact?'truncate':'mt-1 break-words text-slate-600')}>{e.start||'Horário a definir'}{e.place&&' · '+e.place}</span>
      {!e.start&&<span className="block text-xs font-semibold">Prontidão até 08h</span>}
      <span className="mt-1 block text-xs">{e.status} · {count} pendência(s)</span>
      {lateIds.has(e.id)&&<span className="block text-xs font-bold text-rose-800">Prazo vencido</span>}
      {events.some(other=>other.id!==e.id&&conflict(e,other))&&<span className="block text-xs font-bold text-amber-800">Conflito de local</span>}
    </button>;
  }
  function metric(label:string,value:number,Icon:typeof CalendarDays,accent:string){
    return <div className="min-w-0 rounded-xl border border-white/15 bg-white/10 p-3 sm:p-4"><Icon size={18} className={accent} aria-hidden/><p className="mt-2 text-2xl font-black tabular-nums text-white sm:text-3xl">{value}</p><p className="mt-0.5 text-xs font-medium leading-snug text-blue-100">{label}</p></div>;
  }
  return <section className="min-w-0 space-y-5" data-testid="calendar-events">
    <header className="overflow-hidden rounded-2xl bg-gradient-to-br from-[#071b39] via-[#00288e] to-[#174ea6] p-4 text-white shadow-lg sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0"><p className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[.18em] text-blue-200"><CalendarDays size={16}/> EMPROVEX · Aprovisionamento</p><h1 className="mt-2 text-2xl font-black tracking-tight sm:text-3xl">Calendário de Eventos</h1><p className="mt-1 text-sm text-blue-100">Planejamento, prontidão e execução em uma única agenda.</p></div>
        <div className="flex flex-wrap gap-2"><button className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-white px-4 py-2 text-sm font-bold text-[#00288e] shadow-sm hover:bg-blue-50 disabled:opacity-50" disabled={!ready||busy||loading} onClick={()=>create(day)}><Plus size={18}/> Novo evento</button><button className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/30 px-3 py-2 text-sm font-semibold text-white hover:bg-white/10 disabled:opacity-50" disabled={loading||busy} onClick={refresh}><RefreshCw size={16}/> Atualizar agenda</button></div>
      </div>
      <p className="mt-5 text-xs font-semibold capitalize text-blue-200">{monthTitle} · Resumo do mês</p>
      <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="calendar-month-summary">
        {metric('Eventos do mês',monthEvents.length,CalendarDays,'text-blue-200')}
        {metric('Eventos concluídos',monthEvents.filter(e=>e.status==='Concluído').length,CheckCircle2,'text-emerald-200')}
        {metric('Providências abertas',monthPending.length,ClipboardList,'text-blue-200')}
        {metric('Eventos com atraso',monthLate,AlertCircle,'text-rose-200')}
      </div>
    </header>
    {error&&<p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {loading&&<p role="status" className="text-sm text-slate-600">Carregando período da agenda…</p>}
    {ready&&<>
      <section className={card} aria-label="Visão do calendário">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><p className="text-[10px] font-bold uppercase tracking-widest text-slate-500">Agenda operacional</p><h2 className="mt-1 text-xl font-black capitalize text-[#0b1c30] sm:text-2xl">{monthTitle}</h2></div>
          <div className="flex flex-wrap items-center gap-1.5"><button className={button} onClick={()=>move(-1)} aria-label="Período anterior"><ChevronLeft size={18}/></button><button className={button} onClick={()=>setDay(localClock().slice(0,10))}>Hoje</button><button className={button} onClick={()=>move(1)} aria-label="Próximo período"><ChevronRight size={18}/></button><input aria-label="Data de referência" type="date" className="min-w-0 max-w-full rounded-xl border border-slate-200 px-2 py-2 text-sm text-slate-700" value={day} onChange={e=>e.target.value&&setDay(e.target.value)}/></div>
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="inline-flex max-w-full flex-wrap gap-1 rounded-xl bg-slate-100 p-1">{(['Mês','Semana','Lista'] as const).map(v=><button key={v} aria-pressed={view===v} onClick={()=>setView(v)} className={'min-h-9 rounded-lg px-3 text-sm font-bold transition-colors '+(view===v?'bg-white text-[#00288e] shadow-sm':'text-slate-600 hover:text-[#00288e]')}>{v}</button>)}</div>
          <div className="flex flex-wrap gap-1.5">{([{id:'all',label:'Todos'},{id:'pending',label:'Com pendências'},{id:'late',label:'Com atraso'}] as const).map(f=><button key={f.id} onClick={()=>setAttention(f.id)} aria-pressed={attention===f.id} className={'rounded-full border px-3 py-1.5 text-xs font-bold '+(attention===f.id?'border-blue-200 bg-blue-50 text-[#00288e]':'border-slate-200 text-slate-600')}>{f.label}</button>)}</div>
        </div>
        <div className="my-4 grid gap-2 sm:grid-cols-2"><Input name="Filtrar responsável" value={responsible} onChange={setResponsible}/><Label name="Situação"><select className={field} value={status} onChange={e=>setStatus(e.target.value)}><option value="">Todas as situações</option>{eventStates.map(st=><option key={st}>{st}</option>)}</select></Label></div>
        {loading?<p role="status">Consultando período…</p>:<div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(240px,0.36fr)]">
          <div className="min-w-0">
            <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-bold uppercase tracking-wide text-slate-500 sm:gap-1.5 sm:text-xs">{['Seg','Ter','Qua','Qui','Sex','Sáb','Dom'].map(d=><span key={d}>{d}</span>)}</div>
            <div data-testid="calendar-date-grid" className="mt-2 grid grid-cols-7 gap-1 sm:gap-1.5">
              {days.map(d=>{
                const rows=byDay.get(d)||[];
                const outside=view!=='Semana'&&d.slice(0,7)!==month;
                const isToday=d===now.slice(0,10),chosen=d===day;
                const late=rows.some(e=>lateIds.has(e.id));
                return <div key={d} className={'min-w-0 rounded-lg border '+(view==='Lista'?'p-0.5 sm:p-1':'p-0.5 sm:min-h-[108px] sm:p-1.5')+' '+(chosen?'border-blue-500 bg-blue-50/70 ring-1 ring-blue-500':outside?'border-slate-100 bg-slate-50/80':'border-slate-200 bg-white')}>
                  <button type="button" data-testid={'calendar-day-'+d} aria-label={'Selecionar dia '+dateText(d)} aria-pressed={chosen} aria-current={isToday?'date':undefined} onClick={()=>setDay(d)} className={'flex min-h-10 w-full min-w-0 flex-col items-center justify-center rounded-md text-xs font-black hover:bg-blue-100 sm:flex-row sm:justify-between sm:px-1 '+(outside?'text-slate-400':'text-slate-700')}>
                    <span className={isToday?'grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[#00288e] text-white':'grid h-7 w-7 shrink-0 place-items-center'}>{Number(d.slice(-2))}</span>
                    {rows.length>0&&<span className={'text-[10px] font-bold '+(late?'text-rose-700':'text-[#00288e]')}>{rows.length}<span className="sr-only"> eventos</span></span>}
                  </button>
                  {view!=='Lista'&&!outside&&<div className="hidden space-y-1 lg:block">{rows.slice(0,2).map(e=>tile(e,true))}{rows.length>2&&<button className="w-full rounded-md py-1 text-[10px] font-bold text-[#00288e]" onClick={()=>setDay(d)}>+{rows.length-2} eventos</button>}</div>}
                </div>;
              })}
            </div>
            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-600"><span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-blue-600"/> Planejado</span><span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-amber-500"/> Em execução</span><span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-emerald-500"/> Concluído</span><span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-rose-500"/> Atraso</span></div>
          </div>
          <aside data-testid="calendar-selected-day" className="min-w-0 rounded-xl border border-slate-200 bg-slate-50/70 p-3 sm:p-4">
            <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="text-[10px] font-bold uppercase tracking-widest text-slate-500">Dia selecionado</p><h3 className="mt-1 text-lg font-black capitalize text-[#0b1c30]">{new Intl.DateTimeFormat('pt-BR',{weekday:'long',day:'numeric',month:'long',timeZone:'UTC'}).format(new Date(day+'T12:00:00Z'))}</h3><p className="text-xs text-slate-600">{dayEvents.length} evento(s)</p></div><button className={button} disabled={loading||busy} aria-label={'Criar evento em '+dateText(day)} onClick={()=>create(day)}><Plus size={16}/></button></div>
            <div className="mt-3 space-y-2">{dayEvents.map(e=>tile(e))}{!dayEvents.length&&<p className="rounded-lg border border-dashed border-slate-300 p-4 text-sm text-slate-500">Nenhum evento neste dia com os filtros atuais.</p>}</div>
          </aside>
        </div>}
      </section>
      <section className={card} data-testid="calendar-period-agenda">
        <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="text-[10px] font-bold uppercase tracking-widest text-slate-500">Programação completa</p><h2 className="mt-1 text-lg font-black text-[#0b1c30]">{view==='Semana'?'Eventos da semana':'Eventos do mês'}</h2></div><span className="rounded-full bg-blue-50 px-3 py-1 text-xs font-bold text-[#00288e]">{visible.length} eventos</span></div>
        <div className="mt-4 space-y-3">{Array.from(new Set(visible.map(e=>e.date))).map(d=><div key={d} className="grid min-w-0 gap-2 border-t border-slate-100 pt-3 sm:grid-cols-[92px_minmax(0,1fr)]"><button onClick={()=>setDay(d)} className="self-start rounded-lg bg-slate-100 px-3 py-2 text-left text-sm font-bold text-[#00288e]">{dateText(d)}<span className="block text-xs font-medium capitalize text-slate-600">{new Intl.DateTimeFormat('pt-BR',{weekday:'short',timeZone:'UTC'}).format(new Date(d+'T12:00:00Z'))}</span></button><div className="grid min-w-0 gap-2 lg:grid-cols-2">{visible.filter(e=>e.date===d).map(e=>tile(e))}</div></div>)}{!visible.length&&<p className="rounded-xl border border-dashed border-slate-200 p-4 text-sm text-slate-500">Nenhum evento neste período com os filtros atuais.</p>}</div>
      </section>
      <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(240px,0.36fr)]">
        <section className={card}><div className="flex flex-wrap items-start justify-between gap-2"><div><p className="text-[10px] font-bold uppercase tracking-widest text-slate-500">Acompanhamento geral · todas as datas</p><h2 className="mt-1 text-lg font-black text-[#0b1c30]">Providências operacionais</h2></div><span className="rounded-full bg-rose-50 px-3 py-1 text-xs font-bold text-rose-800">{globalObligations.filter(p=>p.bucket==='Atrasadas').length} atrasadas</span></div>
          <div className="mt-4 grid gap-3 md:grid-cols-2">{['Atrasadas','Vencem hoje','Próximos prazos','Sem prazo definido'].map(bucket=><div key={bucket} className={'min-w-0 rounded-xl border p-3 '+(bucket==='Atrasadas'?'border-rose-200 bg-rose-50/40':'border-slate-200 bg-slate-50/40')}><h3 className="flex items-center gap-2 text-sm font-bold">{bucket==='Atrasadas'?<AlertCircle size={16} className="text-rose-700"/>:<Clock size={16}/>} {bucket} ({obligations.filter(p=>p.bucket===bucket).length})</h3>{obligations.filter(p=>p.bucket===bucket).map((p,i)=><div key={p.event.id+p.task.id+i} className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/70 pt-2"><button className="min-w-0 flex-1 text-left text-sm" onClick={()=>open(p.event)}><strong className="block break-words">{p.label}: {p.task.description}</strong><span className="block break-words text-xs text-slate-600">{p.event.title} · {p.task.responsible||'Sem responsável'} · {dateText(p.due)} {p.due.slice(11)}{p.task.review?' · Revisar prazo':''}</span></button>{!isOrder(p.task)&&<button className={button} disabled={busy||loading} onClick={()=>complete(p.event,p.task)} aria-label={'Concluir '+p.task.description}><Check size={16}/> Concluir</button>}</div>)}{!obligations.some(p=>p.bucket===bucket)&&<p className="mt-2 text-xs text-slate-500">Nenhuma providência.</p>}</div>)}</div>
        </section>
        <section className={card}><h2 className="text-lg font-black text-[#0b1c30]">Próximos eventos</h2><div className="mt-3 space-y-2">{upcoming.map(e=><div key={e.id}><p className="mb-1 text-xs font-semibold text-slate-500">{dateText(e.date)}</p>{tile(e)}</div>)}{!upcoming.length&&<p className="text-sm text-slate-500">Nenhum evento futuro.</p>}</div></section>
      </div>
      <p className="text-xs text-slate-500">A agenda reutiliza os dados desta sessão. Use Atualizar agenda para conferir alterações de outras sessões.</p>
    </>}
    {draft&&<CalendarDialog busy={busy} onClose={()=>{historyView.current='';setDraft(null);setError('');}}><form className="w-full min-w-0 max-w-3xl space-y-4 rounded-2xl bg-white p-4 shadow-xl sm:p-6" onSubmit={e=>{e.preventDefault();void save(draft,editing,warnClose);}}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-4"><div><p className="text-[10px] font-bold uppercase tracking-widest text-slate-500">EMPROVEX · Planejamento operacional</p><h2 className="mt-1 text-xl font-black text-[#0b1c30]">{editing?'Detalhes do evento':'Novo evento'}</h2></div><button type="button" className={button} disabled={busy} onClick={()=>{historyView.current='';setDraft(null);setError('');}}>Fechar</button></div>
      {selected&&<div className="rounded-xl border border-blue-200 bg-blue-50/60 p-3"><div className="flex flex-wrap items-center justify-between gap-3"><div className="min-w-0"><p className="text-sm font-black text-[#00288e]">Guia do Evento</p><p className="mt-1 text-xs text-slate-600">PDF A4 com checklist, prazos e responsáveis. Usa a versão salva; salve as alterações antes de imprimir.</p></div><div className="flex flex-wrap gap-2"><button type="button" className={primary} disabled={guideBusy||busy||loading||!ready} onClick={()=>void downloadGuide(selected)}><Printer size={16}/>{guideBusy?'Gerando PDF…':'Imprimir Guia do Evento'}</button><button type="button" className={button} onClick={()=>editAnchor.current?.scrollIntoView({block:'start'})}><Pencil size={16}/> Ir para edição</button></div></div>{guideError&&<p role="alert" className="mt-2 text-sm text-red-800">{guideError}</p>}</div>}
      {selected&&<article className="min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white" data-testid="calendar-event-detail">
        <header className="bg-gradient-to-br from-[#071b39] to-[#00288e] p-5 text-white sm:p-6"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="text-[10px] font-bold uppercase tracking-widest text-blue-200">{selected.type||'Evento operacional'}</p><h2 className="mt-2 break-words text-2xl font-black">{selected.title}</h2><p className="mt-2 flex flex-wrap gap-2 text-sm text-blue-100"><span>{dateText(selected.date)}</span><span>· {selected.start||'Horário a definir'}{selected.end?' – '+selected.end:''}</span></p></div></div><div className="mt-4 flex flex-wrap gap-2"><span className="rounded-lg bg-white/15 px-3 py-1.5 text-xs font-bold">{selected.status}</span><span className="rounded-lg bg-white/15 px-3 py-1.5 text-xs font-bold">Prontidão até {selected.start||'08h'}</span>{lateIds.has(selected.id)&&<span className="rounded-lg bg-rose-100 px-3 py-1.5 text-xs font-bold text-rose-800">Prazo vencido</span>}</div></header>
        <div className="space-y-5 p-4 sm:p-6">
          <div className="grid gap-3 sm:grid-cols-2">{[{label:'Local',value:selected.place,Icon:MapPin},{label:'Coordenação',value:selected.coordinator,Icon:Users},{label:'Público estimado',value:selected.audience,Icon:Users},{label:'Providências',value:selected.tasks.filter(done).length+' de '+selected.tasks.length+' concluídas',Icon:ClipboardList}].map(({label,value,Icon})=><div key={label} className="flex min-w-0 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3"><Icon size={18} className="mt-1 shrink-0 text-[#00288e]"/><div className="min-w-0"><p className="text-xs text-slate-500">{label}</p><p className="break-words text-sm font-bold text-[#0b1c30]">{value||'Não informado'}</p></div></div>)}</div>
          <div><div className="flex items-center justify-between text-xs font-bold text-slate-600"><span>Prontidão das providências</span><span>{selected.tasks.length?Math.round(selected.tasks.filter(done).length*100/selected.tasks.length)+'%':'Sem providências'}</span></div><div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-emerald-500" style={{width:(selected.tasks.length?selected.tasks.filter(done).length*100/selected.tasks.length:0)+'%'}}/></div></div>
          {events.some(other=>other.id!==selected.id&&conflict(selected,other))&&<p className="rounded-xl bg-amber-50 p-3 text-sm font-bold text-amber-900">Atenção: conflito de local e horário com outro evento.</p>}
          {sections.map((section,i)=><section key={section} className="min-w-0 rounded-xl border border-slate-200 p-3 sm:p-4"><h3 className="flex items-center gap-2 font-black text-[#0b1c30]"><span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-blue-50 text-[#00288e]">{i===2?<PackageCheck size={17}/>:<ClipboardList size={17}/>}</span>{section}</h3><div className="mt-3 space-y-2">{selected.tasks.filter(t=>t.section===section).map(t=><div key={t.id} className="min-w-0 rounded-lg bg-slate-50 p-3"><div className="flex flex-wrap items-start justify-between gap-2"><strong className="min-w-0 break-words text-sm text-[#0b1c30]">{t.description}</strong><span className={'rounded-full px-2 py-1 text-xs font-bold '+(done(t)?'bg-emerald-100 text-emerald-800':'bg-white text-slate-700')}>{t.status}</span></div><p className="mt-1 break-words text-xs text-slate-600">Responsável: {t.responsible||'Não definido'}</p><p className="mt-1 break-words text-xs text-slate-600">{isOrder(t)?'Solicitação':'Prazo'}: {t.deadline?dateText(t.deadline)+' às '+t.deadline.slice(11):'Não definido · prontidão '+(selected.start||'08h')}</p>{t.quantity&&<p className="mt-1 break-words text-xs text-slate-600">Quantidade: {t.quantity} {t.unit}</p>}{t.origin&&<p className="mt-1 break-words text-xs text-slate-600">Origem: {t.origin}</p>}{isOrder(t)&&<p className="mt-1 break-words text-xs text-slate-600">Fornecedor: {t.supplier||'Não definido'} · Entrega: {t.delivery?dateText(t.delivery)+' às '+t.delivery.slice(11):'Não definida'}{t.ne?' · NE '+t.ne:''}</p>}{t.review&&<p className="mt-1 text-xs font-bold text-amber-800">Prazo precisa de revisão</p>}{!closed(selected)&&!done(t)&&selectedLateTasks.has(t.id)&&<p className="mt-1 text-xs font-bold text-rose-800">Atrasada</p>}</div>)}{!selected.tasks.some(t=>t.section===section)&&<p className="text-xs text-slate-500">Nenhuma providência registrada.</p>}</div></section>)}
          <section className="min-w-0 rounded-xl bg-slate-50 p-4"><h3 className="font-bold text-[#0b1c30]">Observações</h3><p className="mt-2 whitespace-pre-wrap break-words text-sm text-slate-600">{selected.notes||'Sem observações.'}</p></section>

        </div>
      </article>}
      {selected&&<div ref={editAnchor} className="flex items-center gap-2 border-t border-slate-100 pt-4 text-sm font-black text-[#00288e]"><Pencil size={16}/> Dados para edição</div>}
      {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}{warnClose&&<p role="alert" className="rounded-lg bg-amber-50 p-2 text-sm">Há providências abertas. Salvar novamente confirma o encerramento sem concluí-las.</p>}
      <Input name="Título" required value={draft.title} onChange={s=>patch('title',s)}/><div className="grid gap-3 sm:grid-cols-3"><Input name="Data" type="date" required value={draft.date} onChange={s=>patch('date',s)}/><Input name="Início (opcional)" type="time" value={draft.start} onChange={s=>patch('start',s)}/><Input name="Fim (opcional)" type="time" value={draft.end} onChange={s=>patch('end',s)}/></div>
      {draft.date&&<p className="text-sm font-bold text-[#00288e]">{!draft.start?'Horário a definir · Prontidão até 08h':'Prontidão até '+draft.start} · {dateText(draft.date)}</p>}
      <div className="grid gap-3 sm:grid-cols-2"><Select name="Tipo" value={draft.type} onChange={s=>patch('type',s)} options={['','Almoço','Jantar','Churrasco','Despedida','Aniversariantes do mês','Natal','Aniversário do hospital','Data comemorativa da saúde','Outro']}/><Input name="Local" value={draft.place} onChange={s=>patch('place',s)}/><Input name="Público estimado" value={draft.audience} onChange={s=>patch('audience',s)}/><Input name="Coordenação" value={draft.coordinator} onChange={s=>patch('coordinator',s)}/><Select name="Situação do evento" value={draft.status} onChange={s=>patch('status',s as EventData['status'])} options={eventStates}/></div>
      {editing&&(draft.date!==editing.date||draft.start!==editing.start)&&<p className="rounded-lg bg-amber-50 p-2 text-sm">Os prazos existentes serão preservados e sinalizados para revisão.</p>}
      {sections.map(section=><details key={section} className="rounded-xl border border-slate-200 p-3" open={draft.tasks.some(t=>t.section===section)||undefined}><summary className="cursor-pointer font-bold">{section} ({draft.tasks.filter(t=>t.section===section&&!done(t)).length} pendentes)</summary><div className="mt-3 space-y-3">{draft.tasks.filter(t=>t.section===section).map(t=><div key={t.id} className="space-y-2 rounded-xl bg-slate-50 p-3"><Input name="Providência / itens" value={t.description} onChange={s=>taskPatch(t.id,'description',s)}/><div className="grid gap-2 sm:grid-cols-2"><Input name="Responsável" value={t.responsible} onChange={s=>taskPatch(t.id,'responsible',s)}/><Input name={isOrder(t)?'Prazo para solicitar':'Prazo próprio'} type="datetime-local" value={t.deadline} onChange={s=>taskPatch(t.id,'deadline',s)}/><Input name="Quantidade" value={t.quantity} onChange={s=>taskPatch(t.id,'quantity',s)}/><Input name="Unidade" value={t.unit} onChange={s=>taskPatch(t.id,'unit',s)}/><Input name="Origem" value={t.origin} onChange={s=>taskPatch(t.id,'origin',s)}/><Select name="Situação da providência" value={t.status} onChange={s=>taskPatch(t.id,'status',s)} options={isOrder(t)?orderStates:['Pendente','Em andamento','Concluída']}/>{isOrder(t)&&<><Label name="Fornecedor"><input className={field} list="calendar-suppliers" value={t.supplier} onChange={e=>taskPatch(t.id,'supplier',e.target.value)}/></Label><Input name="Entrega prevista" type="datetime-local" value={t.delivery} onChange={s=>taskPatch(t.id,'delivery',s)}/><Input name="NE (informativa)" value={t.ne} onChange={s=>taskPatch(t.id,'ne',s)}/></>}</div>{t.review&&<label className="block text-sm text-amber-800"><input type="checkbox" checked={!t.review} onChange={()=>taskPatch(t.id,'review',false)}/> Prazos revisados</label>}<button type="button" className={button} onClick={()=>{if(window.confirm('Remover esta providência da versão atual? O histórico será preservado.'))patch('tasks',draft.tasks.filter(x=>x.id!==t.id));}}>Remover providência</button></div>)}<button type="button" className={button} onClick={()=>patch('tasks',[...draft.tasks,blankTask(section,crypto.randomUUID())])}><Plus size={15}/> Adicionar providência</button></div></details>)}
      <datalist id="calendar-suppliers">{suppliers.map((s,i)=><option key={i} value={s}/>)}</datalist>
      <details className="rounded-xl border border-slate-200 p-3"><summary className="font-bold">Observações</summary><textarea aria-label="Observações" className={field+' mt-2'} rows={4} value={draft.notes} onChange={e=>patch('notes',e.target.value)}/></details>
      {editing&&<div className="flex flex-wrap gap-2"><button type="button" className={button} onClick={()=>{historyView.current='';setDraft(duplicate(draft,draft.date));setEditing(null);setHistory(null);}}>Duplicar</button><button type="button" className={button} onClick={()=>void loadHistory(editing)}><History size={15}/> Histórico</button></div>}
      {history&&<div className="text-sm">{history.map((h,i)=><p key={i}>{h}</p>)}</div>}
      <button className={primary+' w-full'} disabled={busy||loading||!ready} type="submit">{busy?'Salvando…':warnClose?'Confirmar encerramento':'Salvar evento'}</button>
    </form></CalendarDialog>}
  </section>;
}
