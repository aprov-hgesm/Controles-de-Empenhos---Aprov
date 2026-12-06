import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { copyValidatedBackup, reserveBackupCopyId, COPY_ID_PROPERTY } from '../lib/backupConsultCopy.mjs';

const sourceId='source_001', copyId='copy_00001', folderId='folder_consult', backupsFolderId='folder_backup', workspaceId='fixture';
const bytes=gzipSync(JSON.stringify({payload:{format:'emprovex-workspace-backup',schemaVersion:1,fixture:true}}));
function mock({publicFolder=false,sourceType='workspace-backup',loseResponse=false,corrupt=false,copyFails=false,missingSource=false}={}) {
  const original={id:sourceId,name:'fixture.json.gz',mimeType:'application/gzip',parents:[backupsFolderId],trashed:false,ownedByMe:true,
    appProperties:{ownerApp:'EMPROVEX',emprovexWorkspaceId:workspaceId,emprovexFileType:sourceType,[COPY_ID_PROPERTY]:copyId}};
  const folder={id:folderId,name:'Consolidado de Dados',mimeType:'application/vnd.google-apps.folder',trashed:false,ownedByMe:true,capabilities:{canAddChildren:true}};
  const files=new Map([[folderId,folder]]);
  if(!missingSource)files.set(sourceId,original);
  const payloads=new Map([[sourceId,bytes]]);
  const calls=[];
  const response=(obj,status=200)=>new Response(JSON.stringify(obj),{status});
  async function request(path,init={},allowed=[]) {
    const url=new URL('https://example.invalid/'+path);
    const parts=url.pathname.split('/').filter(Boolean);
    const method=init.method||'GET';calls.push({path,method});
    if(parts[1]==='generateIds')return response({ids:[copyId]});
    const key=parts[1];
    if(parts[2]==='permissions')return response({permissions:[{type:publicFolder&&key===folderId?'anyone':'user',role:'owner'}]});
    if(parts[2]==='copy'){
      assert.equal(key,sourceId);assert.equal(url.searchParams.get('ignoreDefaultVisibility'),'true');
      const body=JSON.parse(init.body);
      assert.equal(body.id,copyId);
      if(files.has(copyId)){assert.ok(allowed.includes(409));return response({},409);}
      if(copyFails)throw Error('copy unavailable');
      files.set(copyId,{...original,...body,ownedByMe:true,trashed:false});
      payloads.set(copyId,corrupt?Buffer.from('corrupted'):Buffer.from(bytes));
      if(loseResponse){loseResponse=false;throw Error('lost response');}
      return response(files.get(copyId));
    }
    if(method==='PATCH'){
      assert.equal(key,copyId);
      files.set(key,{...files.get(key),...JSON.parse(init.body)});
      return response(files.get(key));
    }
    if(!files.has(key)){assert.ok(allowed.includes(404));return response({},404);}
    if(url.searchParams.get('alt')==='media')return new Response(payloads.get(key));
    return response(files.get(key));
  }
  return {request,files,payloads,calls,original};
}
const input=m=>({request:m.request,sourceId,folderId,backupsFolderId,workspaceId});
test('compressed original and published copy match raw SHA-256 and decode unchanged',async()=>{
  const m=mock();
  assert.equal(await reserveBackupCopyId(m.request),copyId);
  const result=await copyValidatedBackup(input(m));
  assert.equal(result.sha256,createHash('sha256').update(bytes).digest('hex'));
  assert.deepEqual(m.payloads.get(copyId),bytes);
  assert.deepEqual(gunzipSync(m.payloads.get(copyId)),gunzipSync(bytes));
  assert.equal(m.files.get(copyId).appProperties.emprovexFileType,'workspace-backup-copy');
  assert.equal(m.files.get(copyId).name,m.original.name);
  assert.deepEqual(m.files.get(sourceId),m.original);
  await copyValidatedBackup(input(m));
  assert.equal(m.calls.filter(c=>c.method==='POST').length,1);
  assert.equal(m.calls.filter(c=>c.method==='PATCH').length,1);
});
test('lost response reconciles reserved ID without a second copy',async()=>{
  const m=mock({loseResponse:true});
  await assert.rejects(copyValidatedBackup(input(m)),/lost response/);
  assert.equal(m.files.get(copyId).appProperties.emprovexFileType,'workspace-backup-copy-pending');
  await copyValidatedBackup(input(m));
  assert.equal(m.calls.filter(c=>c.method==='POST').length,1);
  assert.equal(m.files.get(copyId).appProperties.emprovexFileType,'workspace-backup-copy');
});
test('copy error preserves source and previous publication',async()=>{
  const m=mock({copyFails:true});
  const previous={id:'previous_copy',name:'old.json.gz'};
  m.files.set(previous.id,previous);
  await assert.rejects(copyValidatedBackup(input(m)),/copy unavailable/);
  assert.deepEqual(m.files.get(previous.id),previous);
  assert.deepEqual(m.payloads.get(sourceId),bytes);
  assert.equal(m.files.has(copyId),false);
  assert.equal(m.calls.some(c=>c.method==='PATCH'||c.method==='DELETE'),false);
});
test('corrupt candidate remains pending, not published or deleted',async()=>{
  const m=mock({corrupt:true});
  await assert.rejects(copyValidatedBackup(input(m)),/SHA-256/);
  assert.equal(m.files.get(copyId).appProperties.emprovexFileType,'workspace-backup-copy-pending');
  assert.deepEqual(m.payloads.get(sourceId),bytes);
  assert.equal(m.calls.some(c=>c.method==='PATCH'||c.method==='DELETE'),false);
});
test('missing original, Auth package, foreign workspace and public destination fail before copy',async()=>{
  for(const m of [mock({missingSource:true}),mock({sourceType:'firebase-auth-backup'}),mock({publicFolder:true})]){
    await assert.rejects(copyValidatedBackup(input(m)));
    assert.equal(m.calls.some(c=>c.method==='POST'),false);
  }
  const m=mock();await assert.rejects(copyValidatedBackup({...input(m),workspaceId:'external'}));
  assert.equal(m.calls.some(c=>c.method==='POST'),false);
});
test('no safe reservation means no copy and no alteration',async()=>{
  const m=mock();delete m.original.appProperties[COPY_ID_PROPERTY];
  await assert.rejects(copyValidatedBackup(input(m)),/Identificador/);
  assert.equal(m.calls.some(c=>c.method==='POST'||c.method==='PATCH'),false);
});
test('manual integration follows successful original and existing retention and restoration contract',()=>{
  const lib=readFileSync('lib/workspaceBackup.ts','utf8');
  const hook=readFileSync('hooks/useWorkspaceBackup.ts','utf8');
  const drive=readFileSync('lib/workspaceBackupDrive.ts','utf8');
  assert.ok(hook.indexOf('const result = await createWorkspaceBackup(')<hook.indexOf('await copyExistingWorkspaceBackup({'));
  assert.match(hook,/trigger === 'manual' && \(consultCopyId \|\| copySetupFailed\)/);
  assert.match(lib,/WORKSPACE_BACKUP_RETENTION_COUNT = 30/);
  assert.match(lib,/await enforceRetention\(session, folderId\)/);
  assert.match(lib,/restoreWorkspaceBackupMissingOnly/);
  assert.match(drive,/key='emprovexFileType' and value='workspace-backup'/);
  const copy=lib.slice(lib.indexOf('export async function copyExistingWorkspaceBackup'),lib.indexOf('export async function listWorkspaceBackupHistory'));
  assert.match(copy,/readWorkspaceBackupFromDrive/);
  assert.doesNotMatch(copy,/getDocs|getDoc\(|setDoc|buildPayload|restoreWorkspace/);
});
