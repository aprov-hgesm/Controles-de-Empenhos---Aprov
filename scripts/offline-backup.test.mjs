import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {COLLECTIONS,SETTINGS,localDay,scheduledWindow,decodeBackupField,runOfflineBackup,createStore,verifyEnvelope,readCalendarBackupSource} from '../lib/server/offlineWorkspaceBackup.mjs';
import {exchangeCode,renewGrant,secretStore,DRIVE_SCOPE} from '../lib/server/offlineBackupOAuth.mjs';
import {blobToText,stableStringify,sha256Text,envelopeForPayload,gzipText} from '../lib/workspaceBackupCore.mjs';
const scope={workspace:'fixture-aprov',ug:'000001',email:'fixture@example.test',uid:'fixture-founder',rootId:'fixture_root',folderId:'fixture_consult',grantVersion:'1'};
const backups='fixture_backups',day='2026-12-06';
const stamp={__emprovexType:'timestamp',seconds:Date.parse('2026-12-06T12:34:56Z')/1000,nanoseconds:123456000};
const calendarPayload={title:'Evento sintético',date:'2026-12-16',start:'',end:'',type:'Outro',place:'Local fictício',audience:'10',coordinator:'Equipe fictícia',status:'Cancelado',notes:'Fixture',tasks:[{id:'t1',section:'Pedidos a fornecedores',description:'Pedido fictício',responsible:'Operador fictício',deadline:'2026-12-15T10:00',quantity:'2',unit:'un',origin:'',supplier:'Fornecedor fictício',ne:'',delivery:'2026-12-15T11:00',status:'Recebido',review:false}]};
const calendarRow={id:'fixture-event',data:{payload:calendarPayload,revision:2,versionId:'fixture-v2',updatedBy:scope.uid,updatedAt:stamp},readiness:{at:'2026-12-16T08:00',basis:'default-08:00'},history:[{id:'fixture-v1',data:{payload:{...calendarPayload,status:'Planejado'},revision:1,versionId:'fixture-v1',updatedBy:scope.uid,updatedAt:stamp}}]};
function fixture({loseOriginal=false,loseCopy=false,badAccount=false,badFolder=false}={}){
 let seq=0,lease=false,reads=0,uploads=0,copies=0;const records=new Map(),files=new Map(),payloads=new Map(),reservations=new Map();
 const folder=(id,name,parent,role)=>({id,name,mimeType:'application/vnd.google-apps.folder',ownedByMe:true,trashed:false,parents:parent?[parent]:[],capabilities:{canAddChildren:true},appProperties:{ownerApp:'EMPROVEX',emprovexWorkspaceId:scope.workspace,emprovexFolderRole:role}});
 files.set(scope.rootId,folder(scope.rootId,'EMPROVEX',null,'root'));
 files.set(backups,folder(backups,'Backups',scope.rootId,'backups'));
 files.set(scope.folderId,folder(scope.folderId,'Consolidado de Dados',null,'backup-consult'));
 for(let i=0;i<30;i++){
  const id='old_backup_'+i;
  files.set(id,{id,name:id,createdTime:new Date(Date.UTC(2026,10,i+1)).toISOString(),parents:[backups],ownedByMe:true,trashed:false,mimeType:'application/gzip',appProperties:{ownerApp:'EMPROVEX',emprovexWorkspaceId:scope.workspace,emprovexFileType:'workspace-backup'}});
 }
 const store={
  authorize:async()=>{},read:async p=>records.has(p)?structuredClone(records.get(p)):null,
  cas:async(p,v,prev)=>{if((records.get(p)?.updateTime||null)!==(prev?.updateTime||null))return false;records.set(p,{data:structuredClone(v),updateTime:String(++seq)});return true;},
  acquireLease:async()=>{if(lease)throw Error('BUSY');lease=true;return {leaseId:'fixture'};},releaseLease:async()=>{lease=false;},
  readCollection:async name=>{reads++;return name==='empenhos'?[{id:'fixture-ne',data:{value:17.25,at:{__emprovexType:'timestamp',seconds:100,nanoseconds:123456789}}}]:[];},
  readCalendar:async()=>{reads++;return [structuredClone(calendarRow)];},
  readSettings:async()=>[{id:'termoRecebimentoCounter',data:{currentNumber:1}}],
  claimCopy:async({sourceId,candidateId})=>{if(!reservations.has(sourceId)&&candidateId)reservations.set(sourceId,candidateId);return reservations.get(sourceId)||null;}
 };
 const response=(v,status=200)=>Response.json(v,{status});
 async function request(path,init={},allowed=[]){
  const u=new URL('https://fixture.invalid/'+path),p=u.pathname.split('/').filter(Boolean),method=init.method||'GET';
  if(p[0]==='about')return response({user:{emailAddress:badAccount?'other@example.test':scope.email}});
  if(p[1]==='generateIds')return response({ids:['reserved_'+(++seq)]});
  if(p[0]==='upload:files'){
   uploads++;const bytes=Buffer.from(await init.body.arrayBuffer()),boundary=init.body.type.split('boundary=')[1];
   const sep=Buffer.from('\r\n\r\n'),metaStart=bytes.indexOf(sep)+4,metaEnd=bytes.indexOf(Buffer.from('\r\n--'+boundary),metaStart);
   const meta=JSON.parse(bytes.subarray(metaStart,metaEnd).toString());
   if(files.has(meta.id)){assert.ok(allowed.includes(409));return response({},409);}
   const start=bytes.indexOf(sep,metaEnd)+4,end=bytes.lastIndexOf(Buffer.from('\r\n--'+boundary+'--'));
   const raw=bytes.subarray(start,end);
   files.set(meta.id,{...meta,ownedByMe:true,trashed:false,size:String(raw.length),createdTime:'2026-12-06T22:00:00Z',sha256Checksum:createHash('sha256').update(raw).digest('hex')});
   payloads.set(meta.id,raw);if(loseOriginal){loseOriginal=false;throw Error('lost original response');}return response(files.get(meta.id));
  }
  if(p.length===1&&method==='GET'){
   const q=u.searchParams.get('q')||'';
   const rows=[...files.values()].filter(f=>q.includes("emprovexFolderRole")?f.id===backups:q.includes("emprovexOriginalBackupId")?q.includes("'"+f.appProperties?.emprovexOriginalBackupId+"'"):f.parents?.includes(backups)&&f.appProperties?.emprovexFileType==='workspace-backup');
   return response({files:rows.sort((a,b)=>String(b.createdTime).localeCompare(String(a.createdTime))),incompleteSearch:false});
  }
  if(p[2]==='permissions')return response({permissions:[{type:badFolder&&p[1]===scope.folderId?'anyone':'user',role:'owner'}]});
  if(p[2]==='copy'){
   copies++;const meta=JSON.parse(init.body),source=files.get(p[1]);
   if(files.has(meta.id))return response({},409);
   files.set(meta.id,{...source,...meta,ownedByMe:true,trashed:false});payloads.set(meta.id,payloads.get(p[1]));
   if(loseCopy){loseCopy=false;throw Error('lost copy response');}return response(files.get(meta.id));
  }
  if(method==='DELETE'){files.delete(p[1]);payloads.delete(p[1]);return new Response(null,{status:204});}
  if(method==='PATCH'){files.set(p[1],{...files.get(p[1]),...JSON.parse(init.body)});return response(files.get(p[1]));}
  if(!files.has(p[1])){assert.ok(allowed.includes(404));return response({},404);}
  if(u.searchParams.get('alt')==='media')return new Response(payloads.get(p[1]));
  return response(files.get(p[1]));
 }
 return {store,request,scope,day,records,files,payloads,get reads(){return reads},get uploads(){return uploads},get copies(){return copies}};
}
test('scheduled original uses the same envelope and a binary identical private copy; retention and daily replay',async()=>{
 const m=fixture();const result=await runOfflineBackup(m);
 const bytes=m.payloads.get(result.sourceId),copy=m.payloads.get(result.copyId);
 assert.deepEqual(bytes,copy);
 const env=JSON.parse(await blobToText(new Blob([bytes])));
 assert.equal(env.payload.format,'emprovex-workspace-backup');assert.equal(env.payload.schemaVersion,1);
 assert.equal(env.integrity.sha256,await sha256Text(stableStringify(env.payload)));
 assert.deepEqual(Object.keys(env.payload.collections).sort(),[...COLLECTIONS,'calendarEvents'].sort());
 assert.equal(env.payload.statistics.recordCount,3);
 assert.deepEqual(env.payload.collections.calendarEvents,[calendarRow]);
 assert.equal(env.payload.statistics.collectionCounts.calendarEvents,1);
 assert.equal(m.files.size,34); // three folders, 30 originals and one copy
 const next=await runOfflineBackup(m);assert.equal(next.replayed,true);
 assert.equal(next.sourceId,result.sourceId);assert.equal(m.reads,6);assert.equal(m.uploads,1);assert.equal(m.copies,1);
});
test('lost original response resumes the same original without another source read',async()=>{
 const m=fixture({loseOriginal:true});await assert.rejects(runOfflineBackup(m),/lost original/);
 const r=await runOfflineBackup(m);assert.equal(m.reads,6);assert.equal(m.uploads,1);assert.deepEqual(m.payloads.get(r.sourceId),m.payloads.get(r.copyId));
});
test('lost copy response leaves original protected and resumes copy only',async()=>{
 const m=fixture({loseCopy:true});await assert.rejects(runOfflineBackup(m),/lost copy/);
 assert.equal(m.records.get('workspaceBackupStatus/'+scope.workspace).data.status,'success');
 const r=await runOfflineBackup(m);assert.equal(m.reads,6);assert.equal(m.uploads,1);assert.equal(m.copies,1);assert.deepEqual(m.payloads.get(r.sourceId),m.payloads.get(r.copyId));
});
test('concurrency uses one shared lease; wrong account and public folder never read operational collections',async()=>{
 const m=fixture();const results=await Promise.allSettled([runOfflineBackup(m),runOfflineBackup(m)]);
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);assert.equal(m.uploads,1);
 for(const x of [fixture({badAccount:true}),fixture({badFolder:true})]){await assert.rejects(runOfflineBackup(x));assert.equal(x.reads,0);assert.equal(x.uploads,0);}
});
test('REST timestamp preserves SDK nanoseconds and unknown types fail closed; scheduler window is Sao Paulo',()=>{
 assert.deepEqual(decodeBackupField({timestampValue:'2026-12-06T12:34:56.123456789Z'}),{__emprovexType:'timestamp',seconds:Date.parse('2026-12-06T12:34:56Z')/1000,nanoseconds:123456789});
 assert.throws(()=>decodeBackupField({bytesValue:'AA=='}),/FIELD_UNSUPPORTED/);
 assert.equal(localDay(new Date('2026-12-07T01:00:00Z')),'2026-12-06');
 assert.equal(scheduledWindow(new Date('2026-12-07T01:00:00Z')),true);
 assert.equal(scheduledWindow(new Date('2026-12-07T02:00:00Z')),false);
});
test('REST adapter rejects wrong founder and out-of-scope collection before reading business data',async()=>{
 const prefix='projects/demo-fixture/databases/demo/documents',root='https://fixture.invalid/'+prefix;let calls=0;
 const store=createStore({root,documentPrefix:prefix,workspace:scope.workspace,ug:scope.ug,email:scope.email,uid:scope.uid,request:async(url)=>{
  calls++;const p=decodeURIComponent(url.slice(root.length+1));const data=p.startsWith('workspaces')?{status:'active',ug:scope.ug,authorizedEmail:scope.email}:{status:'active',firebaseUid:'wrong',workspaceId:scope.workspace,ug:scope.ug};
  return Response.json({name:prefix+'/'+p,updateTime:'fixture',fields:Object.fromEntries(Object.entries(data).map(([k,v])=>[k,{stringValue:v}]))});
 }});
 await assert.rejects(store.authorize(),/SCOPE_DENIED/);
 await assert.rejects(store.readCollection('auditEvents'),/SCOPE_DENIED/);assert.equal(calls,2);
});
const cfg={clientId:'fixture.apps.googleusercontent.com',clientSecret:'fixture-secret',origin:'https://emprovex.com.br',oauthMode:'production',uid:'fixture',workspace:'hgesm-aprov',ug:'160416'};
test('OAuth code exchange stores only refresh grant; renewal does not use browser credentials',async()=>{
 let count=0;const exchange=async(url,init)=>{count++;assert.equal(url,'https://oauth2.googleapis.com/token');assert.equal(init.body.get('redirect_uri'),'https://emprovex.com.br');return Response.json({access_token:'fixture-access-token',refresh_token:'fixture-refresh-token',scope:DRIVE_SCOPE});};
 const grant=await exchangeCode(cfg,'fixture-code-123',exchange);assert.deepEqual(grant,{refreshToken:'fixture-refresh-token',scope:DRIVE_SCOPE});
 const bound={...grant,uid:cfg.uid,workspace:cfg.workspace,ug:cfg.ug};
 const token=await renewGrant(cfg,bound,async(url,init)=>{assert.equal(init.body.get('grant_type'),'refresh_token');assert.equal(init.body.get('refresh_token'),grant.refreshToken);return Response.json({access_token:'renewed-access-token'});});
 assert.equal(token,'renewed-access-token');assert.equal(count,1);
 await assert.rejects(renewGrant(cfg,bound,async()=>Response.json({error:'invalid_grant'},{status:400})),/NEEDS_RECONNECT/);
 await assert.rejects(exchangeCode({...cfg,oauthMode:'testing'},'fixture-code-123',exchange),/CONFIG_PENDING/);
 await assert.rejects(exchangeCode(cfg,'fixture-code-123',async()=>Response.json({access_token:'fixture-access-token',refresh_token:'fixture-refresh-token',scope:'https://www.googleapis.com/auth/drive'})),/OAUTH_SCOPE_MISMATCH/);
});
test('grant uses only fixed Secret Manager resource and exact numeric version',async()=>{
 let data,urls=[];const secrets=secretStore({project:'demo-fixture',request:async(url,init)=>{urls.push(url);if(init.method==='POST'){data=JSON.parse(init.body).payload.data;return Response.json({name:'projects/123/secrets/emprovex-backup-offline-grant/versions/1'});}return Response.json({payload:{data}});}});
 assert.equal(await secrets.add({refreshToken:'fixture-refresh'}),'1');assert.deepEqual(await secrets.read('1'),{refreshToken:'fixture-refresh'});
 await assert.rejects(secrets.read('latest'),/CONSENT_INCOMPLETE/);assert.equal(urls.length,2);
});
test('browser and scheduler authentication remain distinct and manual collection contract unchanged',()=>{
 const route=readFileSync(new URL('../app/api/admin/backup-offline/route.ts',import.meta.url),'utf8');
 assert.match(route,/jwtVerify\(bearer.slice\(7\),jwks/);assert.match(route,/claims.sub!==cfg.schedulerSubject/);assert.match(route,/verifyFounderSession/);assert.match(route,/!old.value.pilotVerified\|\|!await schedulerEnabled/);
 const manual=readFileSync(new URL('../lib/workspaceBackup.ts',import.meta.url),'utf8');assert.match(manual,/assembleBackupPayload/);
 for(const name of [...COLLECTIONS,...SETTINGS])assert.ok(manual.includes("'"+name+"'"));
});

test('OAuth diagnostic codes distinguish missing grant, wrong client, and redirect mismatch without upstream error text',async()=>{
 const code='fixture-code-123';
 await assert.rejects(exchangeCode(cfg,code,async()=>Response.json({access_token:'fixture-access-token',scope:DRIVE_SCOPE})),/OAUTH_REFRESH_MISSING/);
 for(const [error,expected] of [['invalid_client','OAUTH_CLIENT_REJECTED'],['unauthorized_client','OAUTH_CLIENT_REJECTED'],['redirect_uri_mismatch','OAUTH_REDIRECT_MISMATCH'],['invalid_grant','NEEDS_RECONNECT'],['other_error','OAUTH_UNAVAILABLE']]){
  await assert.rejects(exchangeCode(cfg,code,async()=>Response.json({error,error_description:'fixture-sensitive-upstream-detail'},{status:400})),e=>e.message===expected);
 }
});
test('authorization diagnostics use fixed stages and allowlisted codes, never raw error or request',()=>{
 const route=readFileSync(new URL('../app/api/admin/backup-offline/route.ts',import.meta.url),'utf8');
 for(const stage of ['founder-live-check','config-and-state','oauth-exchange','oauth-renewal','workspace-scope','drive-folders','secret-write','state-write'])assert.ok(route.includes("stage='"+stage+"'"));
 assert.match(route,/safeCodes\.has\(e\.message\)\?e\.message:'UNCLASSIFIED'/);
 assert.match(route,/console\.warn\(JSON\.stringify\(\{event:'emprovex-offline-authorization-failed',stage,code\}\)\)/);
});

test('legacy v1 without calendar stays valid; damaged, foreign or mismatched calendar backup is denied',async()=>{
 const m=fixture();const result=await runOfflineBackup(m);
 const bytes=m.payloads.get(result.sourceId),env=await verifyEnvelope(bytes,scope);
 assert.deepEqual(await readCalendarBackupSource(m.request,scope,result.sourceId,env.integrity.sha256),[calendarRow]);
 await assert.rejects(readCalendarBackupSource(m.request,scope,result.sourceId,'0'.repeat(64)),/ORIGINAL_INVALID/);
 await assert.rejects(verifyEnvelope(bytes,{...scope,workspace:'foreign'}),/BACKUP_INVALID/);
 await assert.rejects(verifyEnvelope(bytes,{...scope,ug:'999999'}),/BACKUP_INVALID/);
 await assert.rejects(verifyEnvelope(bytes,{...scope,uid:'other'}),/BACKUP_INVALID/);
 const legacy=structuredClone(env.payload);delete legacy.collections.calendarEvents;delete legacy.statistics.collectionCounts.calendarEvents;legacy.statistics.recordCount--;
 const old=await gzipText(stableStringify(await envelopeForPayload(legacy)));
 assert.equal(Object.hasOwn((await verifyEnvelope(await old.arrayBuffer(),scope)).payload.collections,'calendarEvents'),false);
 for(const mutate of [p=>p.collections.calendarEvents[0].history.pop(),p=>p.collections.calendarEvents.push(p.collections.calendarEvents[0]),p=>p.collections.calendarEvents[0].readiness.at='2026-12-16T09:00']){
  const p=structuredClone(env.payload);mutate(p);
  const blob=await gzipText(stableStringify(await envelopeForPayload(p)));
  await assert.rejects(verifyEnvelope(await blob.arrayBuffer(),scope),/CALENDAR_BACKUP_INVALID/);
 }
});
