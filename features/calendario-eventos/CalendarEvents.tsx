'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { auth } from '@/lib/firebase';
import { CalendarDays, Plus, ChevronLeft, ChevronRight, AlertCircle, Check, Clock, History } from 'lucide-react';
import type { User } from 'firebase/auth';
import { sections, eventStates, orderStates, localClock, addDays, weekStart, readiness, done, closed, isOrder, blankEvent, blankTask, duplicate, reschedule, validate, pending, conflict, type EventData, type EventRecord, type Task, type Section } from './domain';

const field='w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800';
const button='inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-[#00288e] disabled:opacity-50';
const primary=button+' !bg-[#00288e] !text-white';
const card='rounded-2xl border border-slate-200 bg-white p-4 shadow-sm';
const dateText=(d:string)=>d.slice(0,10).split('-').reverse().join('/');
function Label({name,children}:{name:string;children:React.ReactNode}){return <label className="block min-w-0 space-y-1"><span className="text-xs font-semibold text-slate-600">{name}</span>{children}</label>;}
function Input({name,value,onChange,type='text',required=false}:{name:string;value:string;onChange:(s:string)=>void;type?:string;required?:boolean}){return <Label name={name}><input className={field} type={type} value={value} required={required} onChange={e=>onChange(e.target.value)}/></Label>;}
function Select({name,value,onChange,options}:{name:string;value:string;onChange:(s:string)=>void;options:readonly string[]}){return <Label name={name}><select className={field} value={value} onChange={e=>onChange(e.target.value)}>{options.map(s=><option key={s} value={s}>{s||'Não informado'}</option>)}</select></Label>;}
function unpack(e:EventRecord):EventData {const {id,revision,...data}=e;return data;}
// The native modal occupies the browser top layer, outside the shell stacking
// context. The quick navigation cannot intercept taps, and focus stays in the form.
function CalendarDialog({children,busy,onClose}:{children:ReactNode;busy:boolean;onClose:()=>void}){
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const dialog=ref.current;
    if(!dialog)return;
    const previousOverflow=document.body.style.overflow;
    document.body.style.overflow='hidden';
    if(!dialog.open)dialog.showModal();
    return ()=>{if(dialog.open)dialog.close();document.body.style.overflow=previousOverflow;};
  },[]);
  return createPortal(<dialog ref={ref} aria-label="Cadastro de evento" aria-modal="true"
    className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none overflow-y-auto overscroll-contain border-0 bg-transparent p-0 backdrop:bg-slate-950/60"
    onCancel={e=>{e.preventDefault();if(!busy)onClose();}}>
    <div className="flex min-h-full items-start justify-center p-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-8">{children}</div>
  </dialog>,document.body);
}
export function CalendarEvents({user}:{user:User}){
  const [now,setNow]=useState(()=>localClock());
  const [day,setDay]=useState(()=>localClock().slice(0,10));
  const [view,setView]=useState<'Semana'|'Mês'|'Lista'>(()=>typeof window!=='undefined'&&window.matchMedia('(max-width: 639px)').matches?'Lista':'Semana');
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
  const [draft,setDraft]=useState<EventData|null>(null);
  const [editing,setEditing]=useState<EventRecord|null>(null);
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
  const filtered=events.filter(e=>(!status||e.status===status)&&(!responsible||e.coordinator.toLowerCase().includes(responsible.toLowerCase())||e.tasks.some(t=>t.responsible.toLowerCase().includes(responsible.toLowerCase()))));
  const start=view==='Mês'?weekStart(day.slice(0,7)+'-01'):weekStart(day);
  const days=Array.from({length:view==='Mês'?42:7},(_,i)=>addDays(start,i));
  const visible=filtered.filter(e=>e.date>=start&&e.date<=days[days.length-1]&&(view!=='Mês'||e.date.slice(0,7)===day.slice(0,7))).sort((a,b)=>(a.date+(a.start||'99')).localeCompare(b.date+(b.start||'99')));
  const obligations=pending(filtered,now).filter(p=>!responsible||p.task.responsible.toLowerCase().includes(responsible.toLowerCase())||p.event.coordinator.toLowerCase().includes(responsible.toLowerCase()));
  const upcoming=filtered.filter(e=>!closed(e)&&e.date>=now.slice(0,10)).sort((a,b)=>(a.date+(a.start||'99')).localeCompare(b.date+(b.start||'99'))).slice(0,5);
  function open(e:EventRecord){historyView.current=e.id+':'+e.revision;setEditing(e);setDraft(unpack(e));setHistory(null);setError('');setWarnClose(false);}
  function create(date:string){historyView.current='';setEditing(null);setDraft(blankEvent(date));setHistory(null);setError('');setWarnClose(false);}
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
  function move(n:number){if(view!=='Mês')setDay(addDays(day,n*7));else{const d=new Date(day.slice(0,7)+'-01T12:00:00Z');d.setUTCMonth(d.getUTCMonth()+n);setDay(d.toISOString().slice(0,10));}}
  function tile(e:EventRecord){const count=e.tasks.filter(t=>!done(t)).length;return <button key={e.id} onClick={()=>open(e)} className="block w-full min-w-0 break-words rounded-xl border border-slate-200 bg-slate-50 p-2 text-left text-sm hover:border-blue-400"><strong className="block text-[#0b1c30]">{e.title}</strong><span className="block text-xs text-slate-600">{e.start||'Horário a definir'} {e.place&&'· '+e.place}</span>{!e.start&&<span className="block text-xs font-semibold text-[#00288e]">Prontidão até 08h</span>}<span className="block text-xs">{e.status} · {count} pendência(s)</span>{!closed(e)&&count>0&&readiness(e)<now&&<span className="block text-xs font-bold text-red-700">⚠ Prontidão vencida</span>}{events.some(other=>other.id!==e.id&&conflict(e,other))&&<span className="block text-xs font-bold text-amber-800">⚠ Conflito de local</span>}</button>;}
  return <section className="min-w-0 space-y-4" data-testid="calendar-events">
    <header className={card+' flex flex-wrap items-center justify-between gap-3'}><div><p className="text-xs font-bold uppercase tracking-wider text-slate-500">EMPROVEX · Aprovisionamento</p><h1 className="flex items-center gap-2 text-2xl font-black text-[#0b1c30]"><CalendarDays/>Calendário de Eventos</h1><p className="text-sm text-slate-600">Agenda operacional e prontidão das atividades. Atualize para conferir alterações de outras sessões.</p></div><button className={primary} disabled={!ready||busy||loading} onClick={()=>create(day)}><Plus size={16}/> Novo evento</button><button className={button} disabled={loading||busy} onClick={refresh}>Atualizar agenda</button></header>
    {error&&<p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {loading&&<p role="status">Carregando período da agenda…</p>}
    {ready&&<>
    <section className={card}><h2 className="mb-2 font-bold">Próximos eventos</h2><div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{upcoming.map(e=><div key={e.id}><p className="text-xs font-semibold text-slate-500">{dateText(e.date)}</p>{tile(e)}</div>)}{!upcoming.length&&<p className="text-sm text-slate-500">Nenhum evento futuro.</p>}</div></section>
    <section className={card}><h2 className="mb-3 font-bold">Providências operacionais</h2><div className="grid gap-3 md:grid-cols-2">{['Atrasadas','Vencem hoje','Próximos prazos','Sem prazo definido'].map(bucket=><div key={bucket} className="rounded-xl border border-slate-200 p-3"><h3 className="flex items-center gap-2 text-sm font-bold">{bucket==='Atrasadas'?<AlertCircle size={16} className="text-red-700"/>:<Clock size={16}/>} {bucket} ({obligations.filter(p=>p.bucket===bucket).length})</h3>{obligations.filter(p=>p.bucket===bucket).map((p,i)=><div key={p.event.id+p.task.id+i} className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2"><button className="min-w-0 flex-1 text-left text-sm" onClick={()=>open(p.event)}><strong className="block">{p.label}: {p.task.description}</strong><span className="block text-xs text-slate-600">{p.event.title} · {p.task.responsible||'Sem responsável'} · {dateText(p.due)} {p.due.slice(11)}{p.task.review?' · Revisar prazo':''}</span></button>{!isOrder(p.task)&&<button className={button} disabled={busy||loading} onClick={()=>complete(p.event,p.task)} aria-label={'Concluir '+p.task.description}><Check size={16}/> Concluir</button>}</div>)}{!obligations.some(p=>p.bucket===bucket)&&<p className="mt-2 text-xs text-slate-500">Nenhuma providência.</p>}</div>)}</div></section>
    <section className={card}><div className="mb-3 flex flex-wrap items-center gap-2"><button className={button} onClick={()=>move(-1)} aria-label="Período anterior"><ChevronLeft size={17}/></button><button className={button} onClick={()=>{setDay(localClock().slice(0,10));}}>Hoje</button><button className={button} onClick={()=>move(1)} aria-label="Próximo período"><ChevronRight size={17}/></button><input aria-label="Data de referência" type="date" className="rounded-lg border border-slate-300 p-2 text-sm" value={day} onChange={e=>e.target.value&&setDay(e.target.value)}/>{(['Semana','Mês','Lista'] as const).map(v=><button key={v} aria-pressed={view===v} onClick={()=>setView(v)} className={view===v?primary:button}>{v}</button>)}</div>
    <div className="mb-4 grid gap-2 sm:grid-cols-2"><Input name="Filtrar responsável" value={responsible} onChange={setResponsible}/><Select name="Situação" value={status} onChange={setStatus} options={['',...eventStates]}/></div>
    <p className="mb-2 text-sm font-semibold">{dateText(start)} a {dateText(days[days.length-1])}</p>
    {loading?<p role="status">Consultando período…</p>:view==='Lista'?<div className="space-y-2">{visible.map(e=><div key={e.id}><p className="text-xs font-bold text-slate-600">{dateText(e.date)}</p>{tile(e)}</div>)}{!visible.length&&<p>Nenhum evento neste período.</p>}</div>:<div className="grid gap-2 sm:grid-cols-7">{days.map(d=><div key={d} className={'min-w-0 rounded-xl border p-2 '+(d===now.slice(0,10)?'border-blue-500':'border-slate-200')}><div className="mb-2 flex flex-wrap items-center justify-between gap-1"><span className="text-xs font-bold">{new Date(d+'T12:00:00Z').toLocaleDateString('pt-BR',{weekday:'short',day:'2-digit',timeZone:'UTC'})}</span><button className="rounded p-1 text-[#00288e]" aria-label={'Criar evento em '+dateText(d)} disabled={loading||busy} onClick={()=>create(d)}><Plus size={15}/></button></div><div className="space-y-1">{visible.filter(e=>e.date===d).map(tile)}</div></div>)}</div>}</section></>}
    {draft&&<CalendarDialog busy={busy} onClose={()=>{historyView.current='';setDraft(null);setError('');}}><form className="w-full max-w-3xl space-y-4 rounded-2xl bg-white p-4 shadow-xl sm:p-6" onSubmit={e=>{e.preventDefault();void save(draft,editing,warnClose);}}>
      <div className="flex items-center justify-between"><h2 className="text-xl font-black">{editing?'Detalhe do evento':'Novo evento'}</h2><button type="button" className={button} disabled={busy} onClick={()=>{historyView.current='';setDraft(null);setError('');}}>Fechar</button></div>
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
