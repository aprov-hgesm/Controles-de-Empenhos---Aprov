import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import * as core from '../lib/backupConsultCopy.mjs';
import * as backupCore from '../lib/workspaceBackupCore.mjs';

function load(path,mocks){
  const source=readFileSync(new URL('../'+path,import.meta.url),'utf8');
  const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const module={exports:{}};
  const require=name=>{if(!(name in mocks))throw Error('Unexpected dependency '+name);return mocks[name];};
  new Function('require','module','exports',code)(require,module,module.exports);
  return module.exports;
}

test('actual backup export retains 30 originals, validates before delete, and retry never reads operational data',async()=>{
  const records=new Map(), events=[], files=new Map();
  let reads=0, uploads=0;
  const ctx={workspaceId:'fixture-workspace',ug:'000001',email:'founder@example.test'};
  const user={uid:'fixture-founder',email:ctx.email,emailVerified:true,getIdToken:async()=> 'fixture-firebase-token'};
  const session={workspaceId:ctx.workspaceId,email:ctx.email};
  const settings={workspaceId:ctx.workspaceId,rootFolderId:'fixture-root'};
  const old=Array.from({length:31},(_,i)=>({id:'old_'+i,name:'old_'+i,size:1,mimeType:'application/gzip'}));
  for(const file of old)files.set(file.id,new Blob(['fixture']));
  files.set('consolidated_previous',new Blob(['previous intact']));
  const snapshot=key=>({exists:()=>records.has(key),data:()=>records.get(key)});
  const firestore={doc:(_db,...p)=>p.join('/'),getDoc:async key=>snapshot(key),
    getDocs:async()=>{reads++;return {docs:[]};},setDoc:async(k,v)=>records.set(k,v),
    runTransaction:async(_db,fn)=>fn({get:async k=>snapshot(k),set:(k,v)=>records.set(k,v),delete:k=>records.delete(k)}),Timestamp:class{}};
  const drive={ensureWorkspaceBackupFolder:async()=> 'fixture-backups',
    uploadBackupBlob:async(_session,folder,blob,name,properties)=>{
      uploads++;assert.equal(folder,'fixture-backups');assert.equal(properties.emprovexConsultRequested,'1');
      files.set('original_fixture',blob);events.push('upload');return {id:'original_fixture',name,size:blob.size,mimeType:blob.type};
    },
    fetchBackupBlob:async(_s,id)=>{events.push('read '+id);return files.get(id);},
    listWorkspaceBackupFiles:async(_s,folder)=>{assert.equal(folder,'fixture-backups');return [{id:'original_fixture'},...old];},
    deleteBackupFile:async(_s,id)=>{events.push('delete '+id);files.delete(id);},
    copyWorkspaceBackupBinary:async(_s,id,folder,_root,validate)=>{
      assert.equal(folder,'fixture-consult');const bytes=await files.get(id).arrayBuffer();
      await validate(bytes);return {sourceId:id,copyId:'fixture-copy',sha256:'a'.repeat(64),size:bytes.byteLength};
    }};
  const stamp={__emprovexType:'timestamp',seconds:1797254400,nanoseconds:123456000};
  const payload={title:'Evento fictício',date:'2026-12-16',start:'',end:'',type:'Outro',place:'Local de teste',audience:'10',coordinator:'Equipe fictícia',status:'Planejado',notes:'Fixture',tasks:[]};
  const row={id:'event-fixture',data:{payload,revision:1,versionId:'v1',updatedBy:user.uid,updatedAt:stamp},readiness:{at:'2026-12-16T08:00',basis:'default-08:00'},history:[]};
  const origFetch=globalThis.fetch;let calendarReads=0;
  globalThis.fetch=async(url,init)=>{
    assert.equal(url,'/api/admin/backup-offline');assert.equal(new Headers(init.headers).get('Authorization'),'Bearer fixture-firebase-token');
    assert.deepEqual(JSON.parse(init.body),{action:'calendar-export'});calendarReads++;return Response.json({ok:true,calendarEvents:[row]});
  };
  try{
  const mod=load('lib/workspaceBackup.ts',{
    'firebase/firestore':firestore,'./firebase':{db:{},auth:{currentUser:user}},'./hgesmWorkspace':{HGESM_WORKSPACE_ID:ctx.workspaceId,HGESM_UG:ctx.ug,HGESM_SECTOR_EMAIL:ctx.email},'./operationalPaths':{
      operationalScopeFromContext:c=>c.workspaceId,operationalCollectionRef:(_,n)=>n,operationalSettingsDocRef:(_,n)=>n},
    './nsIntegrity':{},'./workspaceBackupDrive':drive,'./workspaceBackupCopy':{
      isFounderBackupCopyScope:()=>true,getFounderBackupCopyDestination:async()=> 'fixture-consult',founderCopyReservation:()=>async()=>null},
    './backupConsultCopy.mjs':core,'./workspaceBackupCore.mjs':backupCore
  });
  const saved=await mod.createWorkspaceBackup({user,context:ctx,session,settings,trigger:'manual',consultCopyRequested:true});
  assert.equal(saved.status.status,'success');assert.equal(uploads,1);assert.equal(reads,5);assert.equal(calendarReads,1);
  assert.equal(events.filter(x=>x.startsWith('delete ')).length,2);
  assert.ok(events.indexOf('read original_fixture')<events.findIndex(x=>x.startsWith('delete ')));
  assert.equal(files.size,31); // 30 originals plus previous consolidated
  const read=await mod.readWorkspaceBackupFromDrive(session,ctx,saved.file.id);
  assert.equal(read.payload.schemaVersion,1);
  assert.equal(read.payload.format,'emprovex-workspace-backup');
  assert.deepEqual(read.payload.collections.calendarEvents,[row]);
  assert.equal(read.payload.statistics.collectionCounts.calendarEvents,1);
  const readsBefore=reads;
  await mod.copyExistingWorkspaceBackup({user,context:ctx,session,settings,fileId:saved.file.id});
  assert.equal(reads,readsBefore);assert.equal(uploads,1);assert.equal(calendarReads,1);
  assert.ok(files.has('consolidated_previous'));
  files.set(saved.file.id,new Blob(['corrupt']));
  await assert.rejects(mod.copyExistingWorkspaceBackup({user,context:ctx,session,settings,fileId:saved.file.id}),/JSON inválido/);
  }finally{globalThis.fetch=origFetch;}
});

test('actual Drive adapter keeps binary download, listing filter and rejects wrong Google account before copying',async()=>{
  const originalFetch=globalThis.fetch, calls=[];
  const binary=new Uint8Array([31,139,1,2,3]);
  globalThis.fetch=async (url,init)=>{
    const u=new URL(url);calls.push({u,init});
    assert.equal(new Headers(init.headers).get('Authorization'),'Bearer fixture-token');
    if(u.pathname.endsWith('/about'))return Response.json({user:{emailAddress:'other@example.test'}});
    if(u.searchParams.get('alt')==='media')return new Response(binary);
    if(u.pathname.endsWith('/files'))return Response.json({files:[{id:'original_fixture',name:'backup.json.gz',size:'5'}]});
    throw Error('Unexpected Drive operation');
  };
  try{
    const drive=load('lib/workspaceBackupDrive.ts',{'./googleDriveWorkspace':{assertWorkspaceGoogleDriveSessionActive:()=>{}},
      './platformIdentity':{normalizePlatformEmail:v=>v.trim().toLowerCase()},'./backupConsultCopy.mjs':core});
    const session={workspaceId:'fixture-workspace',email:'founder@example.test',accessToken:'fixture-token'};
    const data=await drive.fetchBackupBlob(session,'original_fixture');
    assert.deepEqual(new Uint8Array(await data.arrayBuffer()),binary);
    const listed=await drive.listWorkspaceBackupFiles(session,'fixture-backups');
    assert.equal(listed[0].id,'original_fixture');
    assert.match(calls[1].u.searchParams.get('q'),/key='emprovexFileType' and value='workspace-backup'/);
    const before=calls.length;
    await assert.rejects(drive.copyWorkspaceBackupBinary(session,'original_fixture','fixture-consult','fixture-root',async()=>{},async()=>null),/Conta do Google Drive/);
    assert.equal(calls.length,before+1);
    assert.equal(calls.at(-1).init.method,undefined);
  }finally{globalThis.fetch=originalFetch;}
});
