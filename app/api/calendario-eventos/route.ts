import { randomUUID } from 'node:crypto';
import config from '@/firebase-applet-config.json';
import { HGESM_WORKSPACE_ID, HGESM_UG, HGESM_SECTOR_EMAIL } from '@/lib/hgesmWorkspace';
import { verifyFirebaseRequest, FounderAuthError } from '@/lib/server/firebaseFounderAuth';
import { getCloudRunAccessToken } from '@/lib/server/cloudRunServiceIdentity.mjs';
import { validate, reschedule, done, type EventData } from '@/features/calendario-eventos/domain';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
class CalendarError extends Error {
  constructor(public status:number,message:string){super(message);}
}
const fail=(status:number,message:string):never=>{throw new CalendarError(status,message);};
const response=(data:object,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const exact=(v:Record<string,unknown>,keys:string[])=>Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const eventKeys=['title','date','start','end','type','place','audience','coordinator','status','notes'];
const taskKeys=['id','section','description','responsible','deadline','quantity','unit','origin','supplier','ne','delivery','status'];
const validId=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(v)&&!/^__.*__$/.test(v);
function parseEvent(v:unknown):EventData {
  if(!object(v)||!exact(v,[...eventKeys,'tasks'])||eventKeys.some(k=>typeof v[k]!=='string')||!Array.isArray(v.tasks)||v.tasks.length>60)
    return fail(422,'Formato do evento inválido.');
  for(const t of v.tasks){
    if(!object(t)||!exact(t,[...taskKeys,'review'])||taskKeys.some(k=>typeof t[k]!=='string')||!validId(t.id)||typeof t.review!=='boolean')
      return fail(422,'Formato da providência inválido.');
  }
  return v as unknown as EventData;
}
type Wire=Record<string,any>;
function encode(v:unknown):Wire {
  if(typeof v==='string')return {stringValue:v};
  if(typeof v==='boolean')return {booleanValue:v};
  if(typeof v==='number'&&Number.isSafeInteger(v))return {integerValue:String(v)};
  if(Array.isArray(v))return {arrayValue:{values:v.map(encode)}};
  if(object(v))return {mapValue:{fields:fields(v)}};
  return fail(422,'Valor inválido.');
}
function fields(v:Record<string,unknown>):Wire {return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,encode(x)]));}
function decode(v:Wire):any {
  if('stringValue'in v)return v.stringValue;
  if('booleanValue'in v)return v.booleanValue;
  if('integerValue'in v)return Number(v.integerValue);
  if('timestampValue'in v)return v.timestampValue;
  if('nullValue'in v)return null;
  if('arrayValue'in v)return (v.arrayValue.values||[]).map(decode);
  if('mapValue'in v)return decoded(v.mapValue.fields||{});
  return undefined;
}
function decoded(v:Wire):Wire{return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,decode(x)]));}
function emulator():boolean {
  if(process.env.NEXT_PUBLIC_EMPROVEX_E2E_EMULATORS!=='1')return false;
  if(process.env.NODE_ENV!=='development'||process.env.K_SERVICE||process.env.VERCEL||
    process.env.NEXT_PUBLIC_EMPROVEX_E2E_PROJECT_ID!=='demo-emprovex-security'||
    process.env.EMPROVEX_E2E_SERVER_AUTH!=='1'||process.env.EMPROVEX_E2E_LOCAL_LOOPBACK!=='1'||
    process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:8080'||
    !['127.0.0.1:9099','localhost:9099'].includes(process.env.FIREBASE_AUTH_EMULATOR_HOST||''))
    return fail(503,'Ambiente de teste inválido.');
  return true;
}
// Shared authentication and transport for reads and writes. No caller-supplied
// project, collection, UG or workspace can reach the Firestore transport.
async function openCalendar(req:Request){
    const demo=emulator();
    const identity=await verifyFirebaseRequest(req.headers.get('authorization'));
    if(identity.email!==HGESM_SECTOR_EMAIL||!['password','google.com'].includes(identity.signInProvider))return fail(403,'Acesso reservado ao Aprovisionamento.');
    const authRoot=demo?'http://127.0.0.1:9099/identitytoolkit.googleapis.com':'https://identitytoolkit.googleapis.com';
    const lookup=await fetch(authRoot+'/v1/accounts:lookup?key='+encodeURIComponent(demo?'fake-api-key':config.apiKey),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({idToken:identity.idToken}),cache:'no-store',signal:AbortSignal.timeout(10000)});
    if(!lookup.ok)return fail(lookup.status>=500?503:401,'Sessão não validada.');
    const live=(await lookup.json()).users?.[0];
    if(!live||live.localId!==identity.uid||live.email?.toLowerCase()!==identity.email||live.emailVerified!==true||live.disabled===true||typeof identity.claims.auth_time!=='number'||identity.claims.auth_time<Number(live.validSince||0))return fail(403,'Sessão não autorizada.');
    const prefix='projects/'+(demo?'demo-emprovex-security':config.projectId)+'/databases/'+(demo?'(default)':config.firestoreDatabaseId)+'/documents';
    const root=(demo?'http://127.0.0.1:8080':'https://firestore.googleapis.com')+'/v1/'+prefix;
    const token=demo?'owner':await getCloudRunAccessToken();
    async function call(op:string,body:object):Promise<Response>{
      const res=await fetch(root+op,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body),cache:'no-store',signal:AbortSignal.timeout(15000)});
      if(!res.ok){const err=await res.text();return fail(res.status===409||res.status===412||/ABORTED|FAILED_PRECONDITION|ALREADY_EXISTS/.test(err)?409:503,'Não foi possível acessar o calendário. Atualize e tente novamente.');}
      return res;
    }
    const workspace=prefix+'/workspaces/'+HGESM_WORKSPACE_ID;
    const account=prefix+'/platformAccounts/'+HGESM_SECTOR_EMAIL;
    const billing=prefix+'/platformBillingConfig/main';
    return {identity,prefix,workspace,account,billing,call};
}
type CalendarStore=Awaited<ReturnType<typeof openCalendar>>;
function stream(data:string):Wire[]{
  let rows:Wire[];
  try{const j=JSON.parse(data);rows=Array.isArray(j)?j:[j];}
  catch{rows=data.trim().split(/\r?\n/).filter(Boolean).map(l=>JSON.parse(l));}
  return rows;
}
async function readDocuments(store:CalendarStore,names:string[],transaction:string){
  const rows=stream(await (await store.call(':batchGet',{documents:names,transaction})).text());
  const docs=new Map<string,Wire|null>();
  for(const row of rows){const n=row.found?.name||row.missing;if(!names.includes(n)||docs.has(n))return fail(503,'Leitura incompleta.');docs.set(n,row.found||null);}
  if(docs.size!==names.length)return fail(503,'Leitura incompleta.');
  return docs;
}
function authorizeWorkspace(store:CalendarStore,docs:Map<string,Wire|null>){
    const {workspace,account,billing}=store;
    const w=decoded(docs.get(workspace)?.fields||{}),a=decoded(docs.get(account)?.fields||{}),b=decoded(docs.get(billing)?.fields||{});
    if(w.status!=='active'||w.ug!==HGESM_UG||w.authorizedEmail!==HGESM_SECTOR_EMAIL||a.email!==HGESM_SECTOR_EMAIL||
      a.accountType!=='sector'||a.status!=='active'||a.workspaceId!==HGESM_WORKSPACE_ID||a.ug!==HGESM_UG||
      (w.billingPolicyId==='emprovex_individual_ramp_v1'&&b.billingMode==='enforce'&&b.requirePayment===true&&
        !(typeof w.billingEntitlementUntil==='string'&&Date.parse(w.billingEntitlementUntil)>Date.now())))return fail(403,'Workspace não autorizado.');
}
const validDay=(s:string)=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&!Number.isNaN(Date.parse(s+'T12:00:00Z'))&&new Date(s+'T12:00:00Z').toISOString().slice(0,10)===s;
const filter=(fieldPath:string,op:string,value:Wire)=>({fieldFilter:{field:{fieldPath},op,value}});
async function query(store:CalendarStore,transaction:string,parent:string,collectionId:string,options:Wire,limit=500){
  const {prefix,call}=store;
  const rows=stream(await (await call('/'+parent.slice(prefix.length+1)+':runQuery',{transaction,structuredQuery:{from:[{collectionId}],...options,limit:limit+1}})).text());
  const result:Wire[]=[];const seen=new Set<string>();
  const expected=parent+'/'+collectionId+'/';
  for(const row of rows){
    if(!row.document)continue;
    const doc=row.document;const id=typeof doc.name==='string'&&doc.name.startsWith(expected)?doc.name.slice(expected.length):'';
    if(!validId(id)||seen.has(id)||!object(doc.fields))return fail(503,'Consulta incompleta.');
    seen.add(id);result.push({...decoded(doc.fields),id});
    if(result.length>limit)return fail(409,'Limite seguro de consulta excedido. Reduza o período ou solicite revisão técnica.');
  }
  return result;
}
function eventRecord(doc:Wire){
  if(!validId(doc.id)||!Number.isSafeInteger(doc.revision)||doc.revision<1)return fail(503,'Registro inválido.');
  return {...parseEvent(doc.payload),id:doc.id,revision:doc.revision};
}
export async function GET(req:Request){
  let rollback:(()=>Promise<unknown>)|undefined;
  try{
    const store=await openCalendar(req);
    const p=new URL(req.url).searchParams;
    const mode=p.get('mode');
    const allowed=mode==='range'?['mode','from','to','active']:mode==='history'?['mode','id']:mode==='suppliers'?['mode']:[];
    if(!allowed.length||[...p.keys()].some(k=>!allowed.includes(k)||p.getAll(k).length!==1))return fail(422,'Consulta inválida.');
    const from=p.get('from')||'',to=p.get('to')||'',active=p.get('active')||'0',id=p.get('id');
    if(mode==='range'&&(!validDay(from)||!validDay(to)||from>to||Date.parse(to+'T12:00:00Z')-Date.parse(from+'T12:00:00Z')>41*86400000||!['0','1'].includes(active)))return fail(422,'Período inválido.');
    if(mode==='history'&&!validId(id))return fail(422,'Identificador inválido.');
    const {workspace,account,billing,call}=store;
    const tx=(await (await call(':beginTransaction',{options:{readOnly:{}}})).json()).transaction;
    if(typeof tx!=='string'||!tx)return fail(503,'Transação indisponível.');
    rollback=()=>call(':rollback',{transaction:tx});
    authorizeWorkspace(store,await readDocuments(store,[workspace,account,billing],tx));
    if(mode==='range'){
      const range=await query(store,tx,workspace,'calendarEvents',{where:{compositeFilter:{op:'AND',filters:[filter('payload.date','GREATER_THAN_OR_EQUAL',{stringValue:from}),filter('payload.date','LESS_THAN_OR_EQUAL',{stringValue:to})]}},orderBy:[{field:{fieldPath:'payload.date'},direction:'ASCENDING'}]});
      const open=active==='1'?await query(store,tx,workspace,'calendarEvents',{where:filter('payload.status','IN',{arrayValue:{values:['Planejado','Em execução'].map(stringValue=>({stringValue}))}})}):[];
      const inRange=range.map(eventRecord);
      const activeEvents=open.map(eventRecord);
      if(inRange.some(d=>d.date<from||d.date>to)||activeEvents.some(d=>!['Planejado','Em execução'].includes(d.status)))return fail(503,'Consulta fora do escopo.');
      const events=[...new Map([...inRange,...activeEvents].map(d=>[d.id,d])).values()];
      return response({ok:true,events});
    }
    if(mode==='history'){
      const rows=await query(store,tx,workspace+'/calendarEvents/'+id,'history',{orderBy:[{field:{fieldPath:'revision'},direction:'DESCENDING'}]});
      return response({ok:true,history:rows.map(d=>({revision:d.revision,payload:parseEvent(d.payload)}))});
    }
    const rows=await query(store,tx,workspace,'suppliers',{select:{fields:[{fieldPath:'legalName'}]}},1000);
    return response({ok:true,suppliers:[...new Set(rows.map(d=>d.legalName).filter(n=>typeof n==='string'&&n.trim()))].sort()});
  }catch(e){
    if(e instanceof CalendarError||e instanceof FounderAuthError)return response({erro:e.message},e.status);
    return response({erro:'Não foi possível consultar a agenda.'},503);
  }finally{if(rollback)await rollback().catch(()=>undefined);}
}
export async function POST(req:Request){
  let rollback:(()=>Promise<unknown>)|undefined;
  try {
    const store=await openCalendar(req);
    const {identity,workspace,account,billing,call}=store;
    const raw=await req.text();
    if(raw.length>150000)return fail(413,'Evento acima do limite.');
    let input:unknown;try{input=JSON.parse(raw);}catch{return fail(422,'Solicitação inválida.');}
    if(!object(input)||!exact(input,['id','revision','payload','closeConfirmed'])||
      !validId(input.id)||typeof input.revision!=='number'||!Number.isSafeInteger(input.revision)||input.revision<0||typeof input.closeConfirmed!=='boolean')return fail(422,'Solicitação inválida.');
    const value=parseEvent(input.payload);
    const tx=(await (await call(':beginTransaction',{options:{readWrite:{}}})).json()).transaction;
    if(typeof tx!=='string'||!tx)return fail(503,'Transação indisponível.');
    rollback=()=>call(':rollback',{transaction:tx});
    const event=workspace+'/calendarEvents/'+input.id;
    const history=event+'/history/'+randomUUID();
    const docs=await readDocuments(store,[workspace,account,event,billing],tx);
    authorizeWorkspace(store,docs);
    const current=docs.get(event);
    const prior=current?decoded(current.fields):null;
    if((prior?.revision??0)!==input.revision||(!current&&input.revision!==0))return fail(409,'Evento atualizado por outra sessão. Reabra o registro.');
    const old=prior?parseEvent(prior.payload):undefined;
    // O sinal de revisão é calculado no servidor a partir de compromissos persistidos.
    const clean={...value,tasks:value.tasks.map(t=>({...t,review:!!old?.tasks.find(p=>p.id===t.id&&p.review&&p.deadline===t.deadline&&p.delivery===t.delivery)&&t.review}))};
    const next=old?reschedule(old,clean):clean;
    const error=validate(next,old);
    if(error)return fail(422,error);
    if(next.status==='Concluído'&&old?.status!=='Concluído'&&next.tasks.some(t=>!done(t))&&!input.closeConfirmed)return fail(409,'Confirme o encerramento com providências em aberto.');
    const record={payload:next,revision:input.revision+1,versionId:history.split('/').pop()!,updatedBy:identity.uid};
    const write=(name:string,precondition:object)=>({update:{name,fields:fields(record)},updateTransforms:[{fieldPath:'updatedAt',setToServerValue:'REQUEST_TIME'}],currentDocument:precondition});
    await call(':commit',{transaction:tx,writes:[write(event,current?{updateTime:current.updateTime}:{exists:false}),write(history,{exists:false})]});
    rollback=undefined;
    return response({ok:true,id:input.id,revision:record.revision,event:{...next,id:input.id,revision:record.revision}});
  } catch(e){
    if(e instanceof CalendarError||e instanceof FounderAuthError)return response({erro:e.message},e.status);
    return response({erro:'Não foi possível salvar o evento.'},503);
  } finally {if(rollback)await rollback().catch(()=>undefined);}
}
