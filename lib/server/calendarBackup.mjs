import {stableStringify} from '../workspaceBackupCore.mjs';
const requireValid=(ok)=>{if(!ok)throw Error('CALENDAR_BACKUP_INVALID');};
const obj=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const exact=(v,keys)=>obj(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(v)&&!/^__.*__$/.test(v);
const day=v=>typeof v==='string'&&/^\d{4}-\d\d-\d\d$/.test(v)&&Number.isFinite(Date.parse(v+'T12:00:00Z'))&&new Date(v+'T12:00:00Z').toISOString().slice(0,10)===v;
const time=v=>typeof v==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const deadline=v=>typeof v==='string'&&(!v||v.length===16&&day(v.slice(0,10))&&v[10]==='T'&&time(v.slice(11)));
const eventKeys=['title','date','start','end','type','place','audience','coordinator','status','notes'];
const taskKeys=['id','section','description','responsible','deadline','quantity','unit','origin','supplier','ne','delivery','status'];
const sections=['Cardápio e produção','Gêneros e materiais','Pedidos a fornecedores','Preparação do espaço e ambientação'];
function record(v){
 requireValid(exact(v,['payload','revision','versionId','updatedBy','updatedAt'])&&Number.isSafeInteger(v.revision)&&v.revision>=1&&id(v.versionId)&&typeof v.updatedBy==='string'&&v.updatedBy.length>0&&v.updatedBy.length<=128);
 const at=v.updatedAt;
 requireValid(exact(at,['__emprovexType','seconds','nanoseconds'])&&at.__emprovexType==='timestamp'&&Number.isSafeInteger(at.seconds)&&Number.isInteger(at.nanoseconds)&&at.nanoseconds>=0&&at.nanoseconds<1e9);
 const p=v.payload;
 requireValid(exact(p,[...eventKeys,'tasks'])&&eventKeys.every(k=>typeof p[k]==='string')&&day(p.date)&&p.title.trim()&&p.title.length<=180&&p.notes.length<=4000&&p.place.length<=300&&p.coordinator.length<=300&&p.type.length<=100&&p.audience.length<=100&&(!p.start||time(p.start))&&(!p.end||time(p.end)&&p.start&&p.end>p.start)&&['Planejado','Em execução','Concluído','Cancelado'].includes(p.status)&&Array.isArray(p.tasks)&&p.tasks.length<=60);
 const seen=new Set();
 for(const t of p.tasks){
  requireValid(exact(t,[...taskKeys,'review'])&&taskKeys.every(k=>typeof t[k]==='string'&&t[k].length<=300)&&id(t.id)&&!seen.has(t.id)&&sections.includes(t.section)&&t.description.trim()&&deadline(t.deadline)&&deadline(t.delivery)&&typeof t.review==='boolean'&&(t.section===sections[2]?['A solicitar','Solicitado','Confirmado','Recebido','Conferido']:['Pendente','Em andamento','Concluída']).includes(t.status));seen.add(t.id);
 }
 return v;
}
const readiness=p=>({at:p.date+'T'+(p.start||'08:00'),basis:p.start?'event-start':'default-08:00'});
// The latest history document is identical to the current document. Store it once,
// retaining its original ID in data.versionId; rebuild it exactly during recovery.
export function packCalendarEvent(event,history){
 requireValid(exact(event,['id','data'])&&id(event.id)&&Array.isArray(history));
 const current=record(event.data);
 const last=history.find(h=>h.id===current.versionId);
 requireValid(last&&stableStringify(last.data)===stableStringify(current));
 const packed={...event,readiness:readiness(current.payload),history:history.filter(h=>h!==last).sort((a,b)=>a.data.revision-b.data.revision)};
 validateCalendarArchive([packed]);return packed;
}
export function validateCalendarArchive(rows){
 requireValid(Array.isArray(rows)&&rows.length<=50000);
 const ids=new Set();
 for(const e of rows){
  requireValid(exact(e,['id','data','readiness','history'])&&id(e.id)&&!ids.has(e.id)&&Array.isArray(e.history));ids.add(e.id);
  const current=record(e.data);
  requireValid(stableStringify(e.readiness)===stableStringify(readiness(current.payload))&&e.history.length===current.revision-1);
  const versions=new Set([current.versionId]);
  for(let i=0;i<e.history.length;i++){
   const h=e.history[i];
   requireValid(exact(h,['id','data'])&&id(h.id)&&!versions.has(h.id));
   const d=record(h.data);requireValid(d.versionId===h.id&&d.revision===i+1);versions.add(h.id);
  }
 }
 return rows;
}
export function calendarRestoreDocuments(e){
 return [{suffix:'',data:e.data},...e.history.map(h=>({suffix:'/history/'+h.id,data:h.data})),{suffix:'/history/'+e.data.versionId,data:e.data}];
}
export function encodeCalendarFields(v){
 const encode=x=>{
  if(typeof x==='string')return {stringValue:x};
  if(typeof x==='boolean')return {booleanValue:x};
  if(Number.isSafeInteger(x))return {integerValue:String(x)};
  if(Array.isArray(x))return {arrayValue:{values:x.map(encode)}};
  if(obj(x)&&x.__emprovexType==='timestamp'){
   const iso=new Date(x.seconds*1000).toISOString().slice(0,19);
   return {timestampValue:iso+'.'+String(x.nanoseconds).padStart(9,'0')+'Z'};
  }
  if(obj(x))return {mapValue:{fields:encodeCalendarFields(x)}};
  throw Error('CALENDAR_BACKUP_INVALID');
 };
 return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,encode(x)]));
}
