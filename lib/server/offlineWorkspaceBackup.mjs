// One workspace, one scheduled attempt, same envelope and binary copy implementation as manual.
import {assembleBackupPayload,envelopeForPayload,stableStringify,sha256Text,gzipText,blobToText} from '../workspaceBackupCore.mjs';
import {copyValidatedBackup,privateDestination,reserveBackupCopyId,COPY_REQUEST_PROPERTY} from '../backupConsultCopy.mjs';
import {validDriveId,claimBackupCopyReservation} from './backupCopyReservation.mjs';
import {randomUUID} from 'node:crypto';
import {packCalendarEvent,validateCalendarArchive,calendarRestoreDocuments,encodeCalendarFields} from './calendarBackup.mjs';
export const COLLECTIONS=['empenhos','alerts','invoices','comissoes','cronogramas'];
export const SETTINGS=['termoRecebimentoCounter','empenhoClasses'];
const FORMAT='emprovex-workspace-backup', VERSION=1, RETENTION=30;
const fail=code=>{throw Error(code)};
const check=(ok,code)=>{if(!ok)fail(code)};
const json=value=>({headers:{'Content-Type':'application/json'},body:JSON.stringify(value)});
export function localDay(date=new Date()){
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(date).map(x=>[x.type,x.value]));
 return p.year+'-'+p.month+'-'+p.day;
}
export function scheduledWindow(date=new Date()){
 const h=new Intl.DateTimeFormat('en-GB',{timeZone:'America/Sao_Paulo',hour:'2-digit',hourCycle:'h23'}).format(date);
 return Number(h)===22;
}
export function decodeBackupField(v){
 if(!v||typeof v!=='object'||Object.keys(v).length!==1)fail('FIELD_INVALID');
 if('nullValue'in v)return null;
 if('stringValue'in v)return v.stringValue;
 if('booleanValue'in v)return v.booleanValue;
 if('integerValue'in v){const n=Number(v.integerValue);check(Number.isSafeInteger(n),'FIELD_INVALID');return n;}
 if('doubleValue'in v){check(typeof v.doubleValue==='number'&&Number.isFinite(v.doubleValue),'FIELD_INVALID');return v.doubleValue;}
 if('timestampValue'in v){
  const match=/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,9}))?Z$/.exec(v.timestampValue);
  check(match,'FIELD_INVALID');
  const seconds=Date.parse(match[1]+'Z')/1000;
  check(Number.isFinite(seconds),'FIELD_INVALID');
  return {__emprovexType:'timestamp',seconds,nanoseconds:Number((match[2]||'').padEnd(9,'0'))};
 }
 if('mapValue'in v)return decodeBackupFields(v.mapValue.fields||{});
 if('arrayValue'in v)return (v.arrayValue.values||[]).map(decodeBackupField);
 // Never silently transform types outside the existing operational backup contract.
 fail('FIELD_UNSUPPORTED');
}
export function decodeBackupFields(fields){return Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,decodeBackupField(v)]));}
function encode(v){
 if(v===null)return {nullValue:null};
 if(typeof v==='string')return {stringValue:v};
 if(typeof v==='boolean')return {booleanValue:v};
 if(Number.isSafeInteger(v))return {integerValue:String(v)};
 if(typeof v==='number'&&Number.isFinite(v))return {doubleValue:v};
 fail('METADATA_INVALID');
}
const encodeFields=v=>Object.fromEntries(Object.entries(v).map(([k,x])=>[k,encode(x)]));
export function createStore({request,root,documentPrefix,workspace,ug,email,uid}){
 const w='workspaces/'+workspace;
 async function read(path){
  const res=await request(root+'/'+path.split('/').map(encodeURIComponent).join('/'),{method:'GET'});
  if(res.status===404)return null;
  check(res.ok,'FIRESTORE_UNAVAILABLE');const d=await res.json();
  check(d.name===documentPrefix+'/'+path&&typeof d.updateTime==='string','FIRESTORE_IDENTITY');
  return {data:decodeBackupFields(d.fields||{}),updateTime:d.updateTime};
 }
 async function cas(path,value,previous){
  const q=previous?'currentDocument.updateTime='+encodeURIComponent(previous.updateTime):'currentDocument.exists=false';
  const res=await request(root+'/'+path+'?'+q,{method:'PATCH',...json({fields:encodeFields(value)})});
  if(res.status===409||res.status===412||res.status===400&&((await res.clone().json()).error?.status==='FAILED_PRECONDITION'))return false;
  check(res.ok,'FIRESTORE_UNAVAILABLE');return true;
 }
 async function listCollection(path,transaction){
  const out=[],seen=new Set(),pages=new Set();let token='';
  do{
   // ListDocuments defaults to __name__ ASC; avoid redundant ordering unsupported by the emulator.
   const q=new URLSearchParams({pageSize:'200'});if(token)q.set('pageToken',token);if(transaction)q.set('transaction',transaction);
   const res=await request(root+'/'+path+'?'+q,{method:'GET'});
   check(res.ok,'SOURCE_UNAVAILABLE');const page=await res.json();
   check(!page.documents||Array.isArray(page.documents),'SOURCE_INVALID');
   for(const d of page.documents||[]){
    const prefix=documentPrefix+'/'+path+'/';
    const id=typeof d.name==='string'&&d.name.startsWith(prefix)?d.name.slice(prefix.length):'';
    check(id&&id!=='..'&&id!=='.'&&!id.includes('/')&&!seen.has(id)&&seen.size<50000,'SOURCE_INVALID');
    seen.add(id);out.push({id,data:decodeBackupFields(d.fields||{})});
   }
   token=page.nextPageToken||'';check(!token||!pages.has(token)&&pages.size<500,'SOURCE_PAGINATION');
   if(token)pages.add(token);
  }while(token);
  return out;
 }
 async function readCollection(name){
  check(COLLECTIONS.includes(name),'SCOPE_DENIED');
  return listCollection(w+'/'+name);
 }
 async function readCalendar(){
  await authorize();
  const begin=await request(root+':beginTransaction',{method:'POST',...json({options:{readOnly:{}}})});
  check(begin.ok,'SOURCE_UNAVAILABLE');const tx=(await begin.json()).transaction;
  check(typeof tx==='string'&&tx,'SOURCE_INVALID');
  try{
   const events=await listCollection(w+'/calendarEvents',tx),out=[];
   for(const event of events){
    const history=await listCollection(w+'/calendarEvents/'+event.id+'/history',tx);
    out.push(packCalendarEvent(event,history));
   }
   return validateCalendarArchive(out);
  }finally{await request(root+':rollback',{method:'POST',...json({transaction:tx})}).catch(()=>{});}
 }
 async function calendarPlan(rows){
  validateCalendarArchive(rows);await authorize();
  let existing=0;
  for(const e of rows){if(await read(w+'/calendarEvents/'+e.id))existing++;}
  return {backup:rows.length,existing,missing:rows.length-existing};
 }
 async function restoreCalendar(rows){
  validateCalendarArchive(rows);await authorize();
  // Atomic per event, no overwrite of current or historical documents.
  // Fail closed before writing when an event cannot fit one Firestore commit.
  check(rows.every(e=>calendarRestoreDocuments(e).length<=500),'CALENDAR_RESTORE_LIMIT');
  let restored=0,skipped=0;
  for(const e of rows){
   const path=w+'/calendarEvents/'+e.id;
   if(await read(path)){skipped++;continue;}
   const writes=calendarRestoreDocuments(e).map(d=>({update:{name:documentPrefix+'/'+path+d.suffix,fields:encodeCalendarFields(d.data)},currentDocument:{exists:false}}));
   const res=await request(root+':commit',{method:'POST',...json({writes})});
   if(!res.ok){
    const conflict=res.status===409||res.status===412||res.status===400&&(await res.clone().json()).error?.status==='FAILED_PRECONDITION';
    if(conflict&&await read(path)){skipped++;continue;}
    fail('CALENDAR_RESTORE_FAILED');
   }
   restored++;
  }
  return {restored,skipped};
 }
 async function readSettings(){
  const out=[];
  for(const id of SETTINGS){const d=await read(w+'/settings/'+id);if(d)out.push({id,data:d.data});}
  return out;
 }
 async function authorize(){
  const d=await read(w),a=await read('platformAccounts/'+email);
  check(d?.data.status==='active'&&d.data.ug===ug&&d.data.authorizedEmail===email&&a?.data.status==='active'&&
    a.data.firebaseUid===uid&&a.data.accountType==='sector'&&a.data.email===email&&a.data.workspaceId===workspace&&a.data.ug===ug,'SCOPE_DENIED');
 }
 return {read,cas,readCollection,readCalendar,calendarPlan,restoreCalendar,readSettings,authorize,workspacePath:w,
  async acquireLease(){
   const path=w+'/settings/backupLease',prev=await read(path),now=Date.now();
   check(!prev||typeof prev.data.expiresAtMs==='number'&&prev.data.expiresAtMs<=now,'BUSY');
   const lease={leaseId:randomUUID(),ownerUid:uid,acquiredAt:new Date(now).toISOString(),expiresAtMs:now+300000};
   check(await cas(path,lease,prev),'BUSY');return lease;
  },
  async releaseLease(lease){
   const path=w+'/settings/backupLease',prev=await read(path);
   if(prev?.data.leaseId!==lease.leaseId)return;
   // Commit precondition is also supported by the Firestore Emulator; never delete a newer lease.
   const res=await request(root+':commit',{method:'POST',...json({writes:[{delete:documentPrefix+'/'+path,currentDocument:{updateTime:prev.updateTime}}]})});
   const conflict=res.status===409||res.status===412||res.status===404||res.status===400&&(await res.clone().json()).error?.status==='FAILED_PRECONDITION';
   check(res.ok||conflict,'LEASE_RELEASE_FAILED');
  },
  async claimCopy(input,folderId){return claimBackupCopyReservation({request,collectionUrl:root+'/backupConsultCopyReservations',
    ...input,uid,folderId,workspaceId:workspace});}
 };
}
const fields='id,name,mimeType,parents,trashed,ownedByMe,driveId,appProperties,size,sha256Checksum,createdTime,capabilities(canAddChildren)';
const queryFields=encodeURIComponent(fields);
const filePath=id=>'files/'+encodeURIComponent(id)+'?fields='+queryFields;
async function metadata(request,id){
 check(validDriveId(id),'DRIVE_ID_INVALID');
 const r=await request(filePath(id),{},[404]);
 return r.status===404?null:r.json();
}
async function ownPrivate(request,id){
 let token='';const seen=new Set();
 do{
  const q=new URLSearchParams({fields:'nextPageToken,permissions(type,role,deleted)',pageSize:'100'});
  if(token)q.set('pageToken',token);
  const p=await (await request('files/'+id+'/permissions?'+q)).json();
  check(Array.isArray(p.permissions)&&p.permissions.filter(x=>!x.deleted).every(x=>x.type==='user'),'DRIVE_NOT_PRIVATE');
  token=p.nextPageToken||'';check(!token||!seen.has(token)&&seen.size<100,'DRIVE_LIST_INVALID');if(token)seen.add(token);
 }while(token);
}
async function list(request,q){
 const out=[],seen=new Set();let token='';
 do{
  const p=new URLSearchParams({q,spaces:'drive',pageSize:'100',orderBy:'createdTime desc',fields:'nextPageToken,incompleteSearch,files('+fields+')'});
  if(token)p.set('pageToken',token);
  const result=await (await request('files?'+p)).json();
  check(!result.incompleteSearch&&Array.isArray(result.files),'DRIVE_LIST_INVALID');
  out.push(...result.files);token=result.nextPageToken||'';
  check(!token||!seen.has(token)&&seen.size<100,'DRIVE_LIST_INVALID');if(token)seen.add(token);
 }while(token);
 return out;
}
const prop=(k,v)=>"appProperties has { key='"+k+"' and value='"+v+"' }";
export async function verifyFolders(request,{workspace,email,rootId,folderId}){
 check(validDriveId(rootId)&&validDriveId(folderId)&&rootId!==folderId&&/^[a-z0-9_-]+$/.test(workspace),'DESTINATION_INVALID');
 const about=await (await request('about?fields=user(emailAddress)')).json();
 check(about.user?.emailAddress?.toLowerCase()===email,'ACCOUNT_MISMATCH');
 const root=await metadata(request,rootId);
 check(root?.ownedByMe===true&&!root.driveId&&!root.trashed&&root.mimeType==='application/vnd.google-apps.folder'&&root.appProperties?.emprovexWorkspaceId===workspace,'ROOT_INVALID');
 const folders=await list(request,["trashed = false","mimeType = 'application/vnd.google-apps.folder'","'"+rootId+"' in parents",prop('ownerApp','EMPROVEX'),prop('emprovexWorkspaceId',workspace),prop('emprovexFolderRole','backups')].join(' and '));
 check(folders.length===1,'BACKUPS_INVALID');
 const f=folders[0];
 check(validDriveId(f.id)&&f.id!==folderId&&f.ownedByMe===true&&!f.trashed&&!f.driveId&&f.name==='Backups'&&f.parents?.length===1&&f.parents[0]===rootId&&f.capabilities?.canAddChildren===true,'BACKUPS_INVALID');
 await ownPrivate(request,f.id);await privateDestination(request,folderId);
 return f.id;
}
export async function verifyEnvelope(bytes,{workspace,ug,email,uid}){
 const envelope=JSON.parse(await blobToText(new Blob([bytes]))),p=envelope.payload;
 check(p?.format===FORMAT&&p.schemaVersion===VERSION&&p.workspace?.id===workspace&&p.workspace.ug===ug&&p.workspace.accountEmail===email&&p.createdBy?.uid===uid&&p.createdBy.email===email&&
  envelope.integrity?.algorithm==='SHA-256'&&envelope.integrity.sha256===await sha256Text(stableStringify(p)),'BACKUP_INVALID');
 check(p.statistics?.pdfBytesIncluded===false&&[COLLECTIONS.length,COLLECTIONS.length+1].includes(Object.keys(p.collections||{}).length)&&COLLECTIONS.every(k=>Array.isArray(p.collections[k]))&&Object.keys(p.collections||{}).every(k=>COLLECTIONS.includes(k)||k==='calendarEvents')&&Array.isArray(p.settings)&&p.settings.every(x=>SETTINGS.includes(x.id)),'BACKUP_INVALID');
 if(Object.hasOwn(p.collections,'calendarEvents'))validateCalendarArchive(p.collections.calendarEvents);
 return envelope;
}
export async function readCalendarBackupSource(request,scope,fileId,expectedSha256){
 const folder=await verifyFolders(request,scope),file=await metadata(request,fileId);
 check(file?.id===fileId&&file.ownedByMe===true&&!file.trashed&&!file.driveId&&file.parents?.length===1&&file.parents[0]===folder&&file.appProperties?.ownerApp==='EMPROVEX'&&file.appProperties.emprovexWorkspaceId===scope.workspace&&file.appProperties.emprovexFileType==='workspace-backup','ORIGINAL_INVALID');
 await ownPrivate(request,fileId);
 const bytes=await (await request('files/'+fileId+'?alt=media')).arrayBuffer();
 const envelope=await verifyEnvelope(bytes,scope);
 check(file.appProperties.sha256===envelope.integrity.sha256&&envelope.integrity.sha256===expectedSha256,'ORIGINAL_INVALID');
 check(Object.hasOwn(envelope.payload.collections,'calendarEvents'),'CALENDAR_BACKUP_INVALID');
 return envelope.payload.collections.calendarEvents;
}
async function original(request,scope,backupFolderId,id,day){
 const file=await metadata(request,id);if(!file)return null;
 check(file.id===id&&!file.trashed&&!file.driveId&&file.ownedByMe===true&&file.parents?.length===1&&file.parents[0]===backupFolderId&&
  file.appProperties?.ownerApp==='EMPROVEX'&&file.appProperties.emprovexWorkspaceId===scope.workspace&&file.appProperties.emprovexFileType==='workspace-backup'&&file.appProperties.emprovexScheduledWindow===day,'ORIGINAL_INVALID');
 await ownPrivate(request,id);
 const bytes=await (await request('files/'+id+'?alt=media')).arrayBuffer();
 const envelope=await verifyEnvelope(bytes,scope);
 check(file.appProperties.sha256===envelope.integrity.sha256,'ORIGINAL_INVALID');
 return {file,envelope,size:bytes.byteLength};
}
export async function runOfflineBackup({store,request,scope,day,now=()=>new Date(),deadline=Date.now()+240000}){
 check(/^\d{4}-\d{2}-\d{2}$/.test(day),'WINDOW_INVALID');
 const assertTime=()=>check(Date.now()<deadline,'DEADLINE');
 await store.authorize();
 const backupsFolderId=await verifyFolders(request,scope);
 const lease=await store.acquireLease();
 const path='backupOfflineRuns/'+scope.workspace+'_'+day;
 const update=async(next)=>{assertTime();const prev=await store.read(path);check(prev&&prev.data.uid===scope.uid&&prev.data.sourceId===next.sourceId,'RUN_MISMATCH');check(await store.cas(path,{...prev.data,...next},prev),'RUN_CONFLICT');};
 try{
  let entry=await store.read(path);
  if(!entry){
   const sourceId=await reserveBackupCopyId(request);
   assertTime();await store.cas(path,{uid:scope.uid,workspace:scope.workspace,day,sourceId,grantVersion:scope.grantVersion||'fixture',state:'reserved',lastAttemptAt:now().toISOString()},null);
   entry=await store.read(path);
  }
  const job=entry?.data;check(job?.uid===scope.uid&&job.workspace===scope.workspace&&job.day===day&&validDriveId(job.sourceId),'RUN_MISMATCH');
  const sourceId=job.sourceId;
  if(job.state==='success')return {state:'success',sourceId,copyId:job.copyId,replayed:true};
  let saved=await original(request,scope,backupsFolderId,sourceId,day);
  if(!saved){
   // A confirmed original that was subsequently deleted cannot be regenerated blindly.
   check(job.state==='reserved','ORIGINAL_MISSING');
   assertTime();
   const payload=await assembleBackupPayload({user:{uid:scope.uid,email:scope.email},context:{workspaceId:scope.workspace,ug:scope.ug,email:scope.email},
    collectionNames:[...COLLECTIONS,'calendarEvents'],readCollection:name=>name==='calendarEvents'?store.readCalendar():store.readCollection(name),readSettings:store.readSettings,createdAt:now().toISOString(),format:FORMAT,schemaVersion:VERSION});
   const envelope=await envelopeForPayload(payload),blob=await gzipText(stableStringify(envelope));
   const name='emprovex-backup-'+scope.ug+'-'+payload.createdAt.replace(/[-:.]/g,'')+'.'+(blob.type==='application/gzip'?'json.gz':'json');
   const boundary='emprovex_backup_'+randomUUID().replaceAll('-','');
   const meta={id:sourceId,name,mimeType:blob.type,parents:[backupsFolderId],appProperties:{ownerApp:'EMPROVEX',emprovexWorkspaceId:scope.workspace,
    emprovexFileType:'workspace-backup',schemaVersion:String(VERSION),sha256:envelope.integrity.sha256,createdAt:payload.createdAt,[COPY_REQUEST_PROPERTY]:'1',emprovexScheduledWindow:day}};
   const body=new Blob(['--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n',JSON.stringify(meta),'\r\n--'+boundary+'\r\nContent-Type: '+blob.type+'\r\n\r\n',blob,'\r\n--'+boundary+'--'],{type:'multipart/related; boundary='+boundary});
   assertTime();await request('upload:files?uploadType=multipart&ignoreDefaultVisibility=true&fields='+queryFields,{method:'POST',headers:{'Content-Type':body.type},body},[409]);
   saved=await original(request,scope,backupsFolderId,sourceId,day);
   check(saved,'ORIGINAL_UNCONFIRMED');
  }
  const p=saved.envelope.payload;
  await update({sourceId,state:'original-saved',originalAt:p.createdAt,lastAttemptAt:now().toISOString()});
  // Status is existing telemetry only; manual export and scheduled run share the same lease.
  const statusPath='workspaceBackupStatus/'+scope.workspace, previous=await store.read(statusPath);
  if(!previous?.data.lastSuccessAt||previous.data.lastSuccessAt<=p.createdAt){
   assertTime();check(await store.cas(statusPath,{workspaceId:scope.workspace,ug:scope.ug,accountEmail:scope.email,status:'success',
    lastAttemptAt:p.createdAt,lastSuccessAt:p.createdAt,latestFileId:sourceId,latestFileName:saved.file.name,sizeBytes:saved.size,
    recordCount:p.statistics.recordCount,schemaVersion:VERSION,sha256:saved.envelope.integrity.sha256,trigger:'automatic',lastError:'',updatedBy:scope.uid},previous),'STATUS_CONFLICT');
  }
  const result=await copyValidatedBackup({request,sourceId,folderId:scope.folderId,backupsFolderId,workspaceId:scope.workspace,
    validateOriginal:bytes=>verifyEnvelope(bytes,scope),claimReservation:input=>store.claimCopy(input,scope.folderId)});
  // Same retention contract; never remove any original until the new one is validated.
  const all=await list(request,["trashed = false","'"+backupsFolderId+"' in parents",prop('ownerApp','EMPROVEX'),prop('emprovexWorkspaceId',scope.workspace),prop('emprovexFileType','workspace-backup')].join(' and '));
  check(all.some(f=>f.id===sourceId),'RETENTION_UNCERTAIN');
  for(const f of all.slice(RETENTION)){if(f.id===sourceId)continue;assertTime();check(validDriveId(f.id)&&f.ownedByMe===true&&!f.driveId&&f.parents?.length===1&&f.parents[0]===backupsFolderId,'RETENTION_INVALID');await request('files/'+f.id,{method:'DELETE'},[404]);}
  await update({sourceId,state:'success',copyId:result.copyId,completedAt:now().toISOString(),lastAttemptAt:now().toISOString()});
  return {state:'success',sourceId,copyId:result.copyId,replayed:false};
 }finally{await store.releaseLease(lease).catch(()=>{});}
}
