import { NextResponse } from 'next/server';
import { verifyFounderFirebaseRequest, FounderAuthError } from '../../../../lib/server/firebaseFounderAuth';
import { verifyFounderSession, getGoogleAccessToken } from '../../../../lib/server/sectorProvisioningAdmin';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import firebase from '../../../../firebase-applet-config.json';
import { HGESM_SECTOR_EMAIL, HGESM_UG, HGESM_WORKSPACE_ID } from '../../../../lib/hgesmWorkspace';
import { createStore, localDay, scheduledWindow, verifyFolders, runOfflineBackup, readCalendarBackupSource } from '../../../../lib/server/offlineWorkspaceBackup.mjs';
import { exchangeCode, renewGrant, secretStore, validateConfig, type OfflineConfig } from '../../../../lib/server/offlineBackupOAuth.mjs';
import { readBackupCopySetup } from '../../../../lib/server/backupCopySetup.mjs';
import { validDriveId } from '../../../../lib/server/backupCopyReservation.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=300;
const origin='https://emprovex.com.br', path='backupOfflineSettings/'+HGESM_WORKSPACE_ID;
const prefix='projects/'+firebase.projectId+'/databases/'+firebase.firestoreDatabaseId+'/documents';
const root='https://firestore.googleapis.com/v1/'+prefix;
// Direct production Cloud Run service avoids the Hosting rewrite time limit.
const endpoint='https://emprovex-cloudrun-candidate-kvcz7oikxq-rj.a.run.app/api/admin/backup-offline';
const expectedScheduler='emprovex-backup-scheduler@'+firebase.projectId+'.iam.gserviceaccount.com';
const jwks=createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
const reply=(body:object,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'no-store, private','Referrer-Policy':'no-referrer'}});
const check=(ok:unknown,code:string)=>{if(!ok)throw Error(code);};
type Config=OfflineConfig&{schedulerSubject:string};
type State={uid:string;version:string;authorized:boolean;pilotVerified:boolean;scheduleRequested:boolean;authorizedAt:string;lastState?:string;lastAt?:string;lastSuccessAt?:string};
function pinnedUid(){
 const uid=process.env.PRISMA_BACKUP_COPY_FOUNDER_UID?.trim();
 if(process.env.PRISMA_BACKUP_COPY_ENABLED!=='1'||!uid||!process.env.K_SERVICE||!process.env.K_REVISION)throw Error('CONFIG_PENDING');
 return uid;
}
async function founder(request:Request){
 const f=await verifyFounderFirebaseRequest(request.headers.get('authorization'));
 check(f.uid===pinnedUid(),'SCOPE_DENIED');
 return f;
}
function deadlineSignal(deadline:number){
 const ms=Math.min(20000,deadline-Date.now());if(ms<=0)throw Error('DEADLINE');
 return AbortSignal.timeout(ms);
}
async function cloud(deadline=Date.now()+240000){
 const uid=pinnedUid(),token=await getGoogleAccessToken();
 const request=(url:string,init:RequestInit={})=>fetch(url,{...init,headers:{...init.headers,Authorization:'Bearer '+token},redirect:'error',cache:'no-store',signal:deadlineSignal(deadline)});
 const store=createStore({request,root,documentPrefix:prefix,workspace:HGESM_WORKSPACE_ID,ug:HGESM_UG,email:HGESM_SECTOR_EMAIL,uid});
 return {uid,request,store,secrets:secretStore({project:firebase.projectId,request}),deadline};
}
type Cloud=Awaited<ReturnType<typeof cloud>>;
async function config(c:Cloud):Promise<Config>{
 const r=await c.request('https://secretmanager.googleapis.com/v1/projects/'+firebase.projectId+'/secrets/emprovex-backup-offline-config/versions/latest:access',{method:'GET'});
 if(!r.ok)throw Error('CONFIG_PENDING');
 const data=(await r.json()).payload?.data;
 check(typeof data==='string'&&data.length<32000,'CONFIG_PENDING');
 const v=JSON.parse(Buffer.from(data,'base64').toString('utf8'));
 const expectedClient=process.env.NEXT_PUBLIC_GOOGLE_OAUTH_CLIENT_ID?.trim()||'943599311487-u07f8gm4t2opgacr3albafmop8uj4h7u.apps.googleusercontent.com';
 check(v.enabled===true&&v.clientId===expectedClient&&typeof v.schedulerSubject==='string'&&/^\d{10,30}$/.test(v.schedulerSubject),'CONFIG_PENDING');
 return {...validateConfig({clientId:v.clientId,clientSecret:v.clientSecret,oauthMode:v.oauthMode,origin,uid:c.uid,workspace:HGESM_WORKSPACE_ID,ug:HGESM_UG}),schedulerSubject:v.schedulerSubject};
}
async function scope(c:Cloud){
 await c.store.authorize();
 // Revalidate the founder's live identity without any browser credential.
 const lookup=await c.request('https://identitytoolkit.googleapis.com/v1/projects/'+firebase.projectId+'/accounts:lookup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({localId:[c.uid]})});
 check(lookup.ok,'SCOPE_DENIED');const u=(await lookup.json()).users?.[0];
 check(u?.localId===c.uid&&u.email===HGESM_SECTOR_EMAIL&&u.emailVerified===true&&u.disabled!==true,'SCOPE_DENIED');
 const d=await c.store.read('workspaces/'+HGESM_WORKSPACE_ID+'/settings/documentStorage');
 check(d?.data.workspaceId===HGESM_WORKSPACE_ID&&d?.data.accountEmail===HGESM_SECTOR_EMAIL&&d?.data.provider==='google-drive'&&d?.data.status==='configured'&&validDriveId(d?.data.rootFolderId),'DESTINATION_INVALID');
 const folder=await readBackupCopySetup({store:c.request,settingsUrl:root+'/backupConsultCopySettings',uid:c.uid,workspaceId:HGESM_WORKSPACE_ID});
 const folderId=process.env.PRISMA_BACKUP_COPY_FOLDER_ID?.trim()||(folder?.ready?folder.folderId:null);
 if(!validDriveId(folderId)||!validDriveId(d?.data.rootFolderId))throw Error('DESTINATION_INVALID');
 return {uid:c.uid,workspace:HGESM_WORKSPACE_ID,ug:HGESM_UG,email:HGESM_SECTOR_EMAIL,rootId:d.data.rootFolderId as string,folderId};
}
function drive(c:Cloud,token:string){
 return async (path:string,init:RequestInit={},allowed:number[]=[]):Promise<Response>=>{
  const url=path.startsWith('upload:')?'https://www.googleapis.com/upload/drive/v3/'+path.slice(7):'https://www.googleapis.com/drive/v3/'+path;
  const r=await fetch(url,{...init,headers:{...init.headers,Authorization:'Bearer '+token},redirect:'error',cache:'no-store',signal:deadlineSignal(c.deadline)});
  if(!r.ok&&!allowed.includes(r.status))throw Error('DRIVE_UNAVAILABLE');
  return r;
 };
}
async function state(c:Cloud){
 const d=await c.store.read(path);
 if(!d)return null;
 const v=d.data as State;
 check(v.uid===c.uid&&typeof v.authorized==='boolean'&&typeof v.pilotVerified==='boolean'&&typeof v.scheduleRequested==='boolean','CONFIG_PENDING');
 return {doc:d,value:v};
}
async function schedulerState(c:Cloud){
 const r=await c.request('https://cloudscheduler.googleapis.com/v1/projects/'+firebase.projectId+'/locations/southamerica-east1/jobs/emprovex-backup-22h',{method:'GET'});
 if(!r.ok)return null;
 const j=await r.json();
 return ['ENABLED','PAUSED'].includes(j.state)&&j.schedule==='0 22 * * *'&&j.timeZone==='America/Sao_Paulo'&&j.httpTarget?.uri===endpoint&&j.httpTarget?.httpMethod==='POST'&&j.httpTarget?.oidcToken?.serviceAccountEmail===expectedScheduler&&j.httpTarget?.oidcToken?.audience===endpoint?j.state:null;
}
async function schedulerEnabled(c:Cloud){return await schedulerState(c)==='ENABLED';}
async function status(c:Cloud){
 const cfg=await config(c),s=await state(c);
 let authorized=false,needsReconnect=false;
 if(s?.value.authorized){
  try{const token=await renewGrant(cfg,await c.secrets.read(s.value.version));await verifyFolders(drive(c,token),await scope(c));authorized=true;}
  catch{needsReconnect=true;}
 }
 const run=await c.store.read('backupOfflineRuns/'+HGESM_WORKSPACE_ID+'_'+localDay());
 const schedulerReady=authorized&&s?.value.pilotVerified===true&&await schedulerEnabled(c);
 return {available:true,clientId:cfg.clientId,authorized,needsReconnect,pilotVerified:s?.value.pilotVerified===true,schedulerReady,scheduleRequested:s?.value.scheduleRequested===true,
  scheduleEnabled:schedulerReady&&s?.value.scheduleRequested===true,
  lastState:s?.value.lastState==='failed'&&run?.data.state==='reserved'?'failed':run?.data.state||s?.value.lastState||null,lastAt:run?.data.completedAt||run?.data.lastAttemptAt||s?.value.lastAt||null,lastSuccessAt:s?.value.lastSuccessAt||null};
}
export async function GET(request:Request){
 try{await founder(request);return reply(await status(await cloud()));}
 catch(e){if(e instanceof FounderAuthError)return reply({},e.status);return reply({available:false,reason:e instanceof Error&&e.message==='SCOPE_DENIED'?'not-authorized':'configuration-pending'});}
}
async function scheduler(request:Request){
 const bearer=request.headers.get('authorization')||'';
 if(!bearer.startsWith('Bearer '))return reply({},401);
 let claims;
 try{({payload:claims}=await jwtVerify(bearer.slice(7),jwks,{issuer:['https://accounts.google.com','accounts.google.com'],audience:endpoint,algorithms:['RS256']}));}
 catch{return reply({},401);}
 if(claims.email!==expectedScheduler||claims.email_verified!==true)return reply({},403);
 const c=await cloud(),cfg=await config(c);
 if(claims.sub!==cfg.schedulerSubject)return reply({},403);
 const s=await state(c);
 if(!s?.value.authorized)return reply({state:'disabled'});
 const pilot=!s.value.pilotVerified;
 // A pilot is an independently invoked Scheduler job, not a browser-triggered request.
 if(!pilot&&(!s.value.scheduleRequested||!scheduledWindow()))return reply({state:'disabled'});
 const jobState=await schedulerState(c);
 if(!jobState||!pilot&&jobState!=='ENABLED')return reply({state:'configuration-pending'},503);
 try{
  const token=await renewGrant(cfg,await c.secrets.read(s.value.version));
  const target=await scope(c),day=localDay();
  const result=await runOfflineBackup({store:c.store,request:drive(c,token),scope:{...target,grantVersion:s.value.version},day,deadline:c.deadline});
  const latest=await state(c);
  const run=await c.store.read('backupOfflineRuns/'+HGESM_WORKSPACE_ID+'_'+day);
  if(latest?.value.authorized&&latest.value.version===s.value.version&&run?.data.state==='success'){
   const pilotVerified=latest.value.pilotVerified||run.data.grantVersion===s.value.version;
   const lastSuccessAt=String(run.data.completedAt);
   check(await c.store.cas(path,{...latest.value,pilotVerified,lastState:'success',lastAt:lastSuccessAt,lastSuccessAt},latest.doc),'RUN_CONFLICT');
  }
  return reply({state:result.state,replayed:result.replayed});
 }catch{
  try{
   const latest=await state(c);
   if(latest?.value.authorized&&latest.value.version===s.value.version){
    const run=await c.store.read('backupOfflineRuns/'+HGESM_WORKSPACE_ID+'_'+localDay());
    await c.store.cas(path,{...latest.value,lastState:run?.data.state==='original-saved'?'original-saved':'failed',lastAt:new Date().toISOString()},latest.doc);
   }
  }catch{}
  return reply({state:'failed'},503);
 }
}
export async function POST(request:Request){
 let stage:string|null=null;
 try{
  // Different auth modes are never allowed to fall back to one another.
  if(!request.headers.get('origin')){
   return await scheduler(request);
  }
  if(request.headers.get('origin')!==origin||request.headers.get('x-requested-with')!=='XMLHttpRequest')return reply({},403);
  const f=await founder(request);stage='founder-live-check';
  const live=await verifyFounderSession(request.headers.get('authorization')!.slice(7));
  if(live.uid!==f.uid)return reply({},403);
  const raw=await request.text();if(raw.length>5000)return reply({},400);
  const data=JSON.parse(raw);if(!data||typeof data!=='object'||Array.isArray(data))return reply({},400);
  // The manual backup keeps its existing browser export/upload flow.
  // Only the server-protected calendar is obtained through the same store as the 22h job.
  if(data.action==='calendar-export'&&Object.keys(data).length===1){
   stage='calendar-export';
   const c=await cloud();
   const calendarEvents=await c.store.readCalendar();
   return reply({ok:true,calendarEvents});
  }
  if(['calendar-plan','calendar-restore'].includes(data.action)){
   stage='calendar-recovery';
   const restoring=data.action==='calendar-restore';
   const keys=restoring?['action','fileId','sha256','confirmMissingOnly']:['action','fileId','sha256'];
   if(Object.keys(data).length!==keys.length||!keys.every(k=>Object.hasOwn(data,k))||!validDriveId(data.fileId)||typeof data.sha256!=='string'||!/^[a-f0-9]{64}$/.test(data.sha256)||restoring&&data.confirmMissingOnly!==true)return reply({ok:false},400);
   const c=await cloud(),cfg=await config(c),old=await state(c);
   if(!old?.value.authorized)return reply({ok:false,reason:'needs-reconnect'},409);
   const target=await scope(c);
   const token=await renewGrant(cfg,await c.secrets.read(old.value.version));
   const calendarEvents=await readCalendarBackupSource(drive(c,token),target,data.fileId,data.sha256);
   const result=restoring?await c.store.restoreCalendar(calendarEvents):await c.store.calendarPlan(calendarEvents);
   return reply({ok:true,result});
  }
  stage='config-and-state';
  const c=await cloud(),cfg=await config(c);
  const old=await state(c);
  if(data.action==='authorize'&&Object.keys(data).every(k=>['action','code'].includes(k))){
   stage='oauth-exchange';
   const grant=await exchangeCode(cfg,data.code);
   const bound={...grant,uid:c.uid,workspace:HGESM_WORKSPACE_ID,ug:HGESM_UG};
   // A refreshed token must see both original folders; no new destinations are created.
   stage='oauth-renewal';
   const token=await renewGrant(cfg,bound);
   stage='workspace-scope';
   const target=await scope(c);
   stage='drive-folders';
   await verifyFolders(drive(c,token),target);
   stage='secret-write';
   const version=await c.secrets.add(bound);
   stage='state-write';
   check(await c.store.cas(path,{uid:c.uid,version,authorized:true,pilotVerified:false,scheduleRequested:true,authorizedAt:new Date().toISOString()},old?.doc||null),'CONFLICT');
  }else if(data.action==='enable'&&Object.keys(data).length===1){
   if(!old?.value.authorized||!old.value.pilotVerified||!await schedulerEnabled(c))return reply({ok:false,reason:'pilot-or-scheduler-pending'},409);
   check(await c.store.cas(path,{...old.value,scheduleRequested:true},old.doc),'CONFLICT');
  }else if(data.action==='disable'&&Object.keys(data).length===1){
   if(old)check(await c.store.cas(path,{...old.value,authorized:false,scheduleRequested:false,pilotVerified:false},old.doc),'CONFLICT');
  }else return reply({},400);
  return reply({ok:true});
 }catch(e){
  if(stage){
   // Never emit upstream error bodies, identities, paths, credentials or arbitrary messages.
   const safeCodes=new Set(['CONFIG_PENDING','CODE_INVALID','NEEDS_RECONNECT','OAUTH_UNAVAILABLE','OAUTH_CLIENT_REJECTED','OAUTH_REDIRECT_MISMATCH','OAUTH_SCOPE_MISMATCH','OAUTH_REFRESH_MISSING','CONSENT_INCOMPLETE','ROTATION_REQUIRES_RECONNECT','SCOPE_DENIED','DESTINATION_INVALID','SOURCE_UNAVAILABLE','DRIVE_UNAVAILABLE','ACCOUNT_MISMATCH','ROOT_INVALID','BACKUPS_INVALID','DRIVE_NOT_PRIVATE','DRIVE_LIST_INVALID','SECRET_WRITE_FAILED','SECRET_UNAVAILABLE','SECRET_INVALID','CONFLICT','DEADLINE','CALENDAR_BACKUP_INVALID','CALENDAR_RESTORE_LIMIT','CALENDAR_RESTORE_FAILED','ORIGINAL_INVALID']);
   const code=e instanceof Error&&safeCodes.has(e.message)?e.message:'UNCLASSIFIED';
   console.warn(JSON.stringify({event:'emprovex-offline-authorization-failed',stage,code}));
  }
  return reply({ok:false},e instanceof FounderAuthError?e.status:503);
 }
}
