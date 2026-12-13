export const sections = ['Cardápio e produção','Gêneros e materiais','Pedidos a fornecedores','Preparação do espaço e ambientação'] as const;
export type Section = typeof sections[number];
export const orderStates = ['A solicitar','Solicitado','Confirmado','Recebido','Conferido'] as const;
export const eventStates = ['Planejado','Em execução','Concluído','Cancelado'] as const;
export type EventState = typeof eventStates[number];
export type Task = { id:string; section:Section; description:string; responsible:string; deadline:string; quantity:string; unit:string; origin:string; supplier:string; ne:string; delivery:string; status:string; review:boolean };
export type EventData = { title:string; date:string; start:string; end:string; type:string; place:string; audience:string; coordinator:string; status:EventState; notes:string; tasks:Task[] };
export type EventRecord = EventData & {id:string; revision:number};
export function localClock(now = new Date()):string {
  const parts = new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now);
  const part=(k:string)=>parts.find(p=>p.type===k)?.value || '';
  return part('year')+'-'+part('month')+'-'+part('day')+'T'+part('hour')+':'+part('minute');
}
export function addDays(day:string,n:number):string {
  const d=new Date(day+'T12:00:00Z'); d.setUTCDate(d.getUTCDate()+n); return d.toISOString().slice(0,10);
}
export function weekStart(day:string):string {return addDays(day,-((new Date(day+'T12:00:00Z').getUTCDay()+6)%7));}
export function readiness(e:EventData):string {return e.date+'T'+(e.start||'08:00');}
export function isOrder(t:Task):boolean {return t.section===sections[2];}
export function done(t:Task):boolean {return isOrder(t)?t.status==='Conferido':t.status==='Concluída';}
export function closed(e:EventData):boolean {return e.status==='Cancelado'||e.status==='Concluído';}
export function blankEvent(date:string):EventData {return {title:'',date,start:'',end:'',type:'',place:'',audience:'',coordinator:'',status:'Planejado',notes:'',tasks:[]};}
export function blankTask(section:Section,id:string):Task {return {id,section,description:'',responsible:'',deadline:'',quantity:'',unit:'',origin:'',supplier:'',ne:'',delivery:'',status:section===sections[2]?'A solicitar':'Pendente',review:false};}
export function duplicate(e:EventData,date:string):EventData {
  return {...e,date,status:'Planejado',tasks:e.tasks.map(t=>({...t,deadline:'',delivery:'',status:isOrder(t)?'A solicitar':'Pendente',review:false}))};
}
export function reschedule(old:EventData,next:EventData):EventData {
  if(old.date===next.date&&old.start===next.start)return next;
  return {...next,tasks:next.tasks.map(t=>done(t)?t:{...t,review:!!(t.deadline||t.delivery)||t.review})};
}
const validDay=(s:string)=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&!Number.isNaN(Date.parse(s+'T12:00:00Z'))&&new Date(s+'T12:00:00Z').toISOString().slice(0,10)===s;
const validTime=(s:string)=>/^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const validDeadline=(s:string)=>!s||(validDay(s.slice(0,10))&&s[10]==='T'&&validTime(s.slice(11)));
export function validate(e:EventData,old?:EventData):string {
  if(!e.title.trim()||!validDay(e.date))return 'Informe título e data válidos.';
  if(e.title.length>180||e.notes.length>4000||e.tasks.length>60||e.place.length>300||e.coordinator.length>300||e.type.length>100||e.audience.length>100)return 'Limite de título, observações ou providências excedido.';
  if((e.start&&!validTime(e.start))||(e.end&&(!e.start||!validTime(e.end)||e.end<=e.start)))return 'Confira os horários de início e fim.';
  if(!eventStates.includes(e.status))return 'Situação do evento inválida.';
  if(new Set(e.tasks.map(t=>t.id)).size!==e.tasks.length)return 'Providência duplicada.';
  for(const t of e.tasks){
    if(!t.description.trim()||!sections.includes(t.section)||!validDeadline(t.deadline)||!validDeadline(t.delivery))return 'Confira a descrição e os prazos das providências.';
    if([t.description,t.responsible,t.quantity,t.unit,t.origin,t.supplier,t.ne].some(v=>v.length>300))return 'Campo da providência muito longo.';
    if(isOrder(t)?!orderStates.some(s=>s===t.status):!['Pendente','Em andamento','Concluída'].includes(t.status))return 'Situação da providência inválida.';
    const prior=old?.tasks.find(p=>p.id===t.id);
    if(done(t)&&prior&&done(prior)&&prior.deadline===t.deadline&&prior.delivery===t.delivery)continue;
    // A remarcação preserva compromissos; novos prazos incompatíveis são bloqueados.
    if(t.deadline>readiness(e)&&!(prior?.deadline===t.deadline&&t.review))return 'Prazo posterior à prontidão: '+t.description;
    if(t.delivery>readiness(e)&&!(prior?.delivery===t.delivery&&t.review))return 'Entrega posterior à prontidão: '+t.description;
    if(isOrder(t)&&t.deadline&&t.delivery&&t.deadline>=t.delivery)return 'Solicite antes da entrega: '+t.description;
    if(isOrder(t)&&t.delivery&&t.delivery>=readiness(e)&&!(prior?.delivery===t.delivery&&t.review))return 'Reserve tempo para conferência antes da prontidão: '+t.description;
  }
  return '';
}
export type Pending = {event:EventRecord;task:Task;due:string;label:string;bucket:string};
export function pending(events:EventRecord[],now:string):Pending[]{
  const rows:Pending[]=[];
  for(const event of events.filter(e=>!closed(e)))for(const task of event.tasks.filter(t=>!done(t))){
    const order=isOrder(task); const request=order&&task.status==='A solicitar';
    const explicit=order&&!request?(task.status==='Recebido'?'':task.delivery):task.deadline;
    const limit=readiness(event);
    const due=explicit&&explicit<limit?explicit:limit;
    const label=request?'Solicitar':order&&task.status==='Recebido'?'Conferir':order?'Receber e conferir':'Preparar';
    const bucket=due<now?'Atrasadas':due.slice(0,10)===now.slice(0,10)?'Vencem hoje':!explicit?'Sem prazo definido':'Próximos prazos';
    rows.push({event,task,due,label,bucket});
    if(request&&task.delivery&&task.delivery<now)rows.push({event,task,due:task.delivery,label:'Entrega prevista vencida',bucket:'Atrasadas'});
  }
  return rows.sort((a,b)=>a.due.localeCompare(b.due));
}
export function conflict(a:EventData,b:EventData):boolean {
  return !closed(a)&&!closed(b)&&a.date===b.date&&!!a.place.trim()&&a.place.trim().toLocaleLowerCase('pt-BR')===b.place.trim().toLocaleLowerCase('pt-BR')&&!!a.start&&!!a.end&&!!b.start&&!!b.end&&a.start<b.end&&b.start<a.end;
}
