import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { copyValidatedBackup, inspectBackupCopy, reserveBackupCopyId, COPY_ID_PROPERTY, COPY_REQUEST_PROPERTY } from '../lib/backupConsultCopy.mjs';

const sourceId='source_001', copyId='copy_00001', folderId='folder_consult', backupsFolderId='folder_backup', workspaceId='fixture';
const bytes=gzipSync(JSON.stringify({payload:{format:'emprovex-workspace-backup',schemaVersion:1,fixture:true}}));
function mock({publicFolder=false,sourceType='workspace-backup',loseResponse=false,corrupt=false,copyFails=false,missingSource=false,unreserved=false,reserveFails=false,invalidOriginal=false,lostFinalize=false}={}) {
  const original={id:sourceId,name:'fixture.json.gz',mimeType:'application/gzip',parents:[backupsFolderId],trashed:false,ownedByMe:true,
    appProperties:{ownerApp:'EMPROVEX',emprovexWorkspaceId:workspaceId,emprovexFileType:sourceType,[COPY_ID_PROPERTY]:copyId}};
  if(unreserved){delete original.appProperties[COPY_ID_PROPERTY];original.appProperties[COPY_REQUEST_PROPERTY]='1';}
  const folder={id:folderId,name:'Consolidado de Dados',mimeType:'application/vnd.google-apps.folder',trashed:false,ownedByMe:true,capabilities:{canAddChildren:true}};
  const files=new Map([[folderId,folder]]);
  let canonical=null, serial=0;
  if(!missingSource)files.set(sourceId,original);
  const payloads=new Map([[sourceId,invalidOriginal?Buffer.from('invalid'):bytes]]);
  const calls=[];
  const response=(obj,status=200)=>new Response(JSON.stringify(obj),{status});
  async function request(path,init={},allowed=[]) {
    const url=new URL('https://example.invalid/'+path);
    const parts=url.pathname.split('/').filter(Boolean);
    const method=init.method||'GET';calls.push({path,method});
    if(parts[1]==='generateIds'){
      if(reserveFails){reserveFails=false;throw Error('reservation unavailable');}
      return response({ids:[unreserved?'copy_generated_'+(++serial):copyId]});
    }
    if(parts.length===1 && method==='GET'){
      return response({files:[...files.values()].filter(f=>f.appProperties?.emprovexOriginalBackupId===sourceId),incompleteSearch:false});
    }
    const key=parts[1];
    if(parts[2]==='permissions')return response({permissions:[{type:publicFolder&&key===folderId?'anyone':'user',role:'owner'}]});
    if(parts[2]==='copy'){
      assert.equal(key,sourceId);assert.equal(url.searchParams.get('ignoreDefaultVisibility'),'true');
      const body=JSON.parse(init.body);
      assert.equal(body.id,canonical);
      if(files.has(body.id)){assert.ok(allowed.includes(409));return response({},409);}
      if(copyFails)throw Error('copy unavailable');
      files.set(body.id,{...original,...body,ownedByMe:true,trashed:false});
      payloads.set(body.id,corrupt?Buffer.from('corrupted'):Buffer.from(bytes));
      if(loseResponse){loseResponse=false;throw Error('lost response');}
      return response(files.get(body.id));
    }
    if(method==='PATCH'){
      assert.equal(key,canonical);
      files.set(key,{...files.get(key),...JSON.parse(init.body)});
      if(lostFinalize){lostFinalize=false;throw Error('lost finalize response');}
      return response(files.get(key));
    }
    if(!files.has(key)){assert.ok(allowed.includes(404));return response({},404);}
    if(url.searchParams.get('alt')==='media')return new Response(payloads.get(key));
    return response(files.get(key));
  }
  async function claimReservation({candidateId}){if(!canonical&&candidateId)canonical=candidateId;return canonical;}
  async function validateOriginal(raw){assert.deepEqual(Buffer.from(raw),bytes,'invalid original');}
  return {request,files,payloads,calls,original,claimReservation,validateOriginal};
}
const input=m=>({request:m.request,sourceId,folderId,backupsFolderId,workspaceId,claimReservation:m.claimReservation,validateOriginal:m.validateOriginal});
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
  await assert.rejects(copyValidatedBackup(input(m)),/não marcado/);
  assert.equal(m.calls.some(c=>c.method==='POST'||c.method==='PATCH'),false);
});
test('manual integration follows successful original and existing retention and restoration contract',()=>{
  const lib=readFileSync('lib/workspaceBackup.ts','utf8');
  const hook=readFileSync('hooks/useWorkspaceBackup.ts','utf8');
  const drive=readFileSync('lib/workspaceBackupDrive.ts','utf8');
  assert.ok(hook.indexOf('const result = await createWorkspaceBackup(')<hook.indexOf('await copyExistingWorkspaceBackup({'));
  assert.match(hook,/trigger === 'manual' && consultCopyRequested/);
  assert.match(lib,/WORKSPACE_BACKUP_RETENTION_COUNT = 30/);
  assert.match(lib,/await enforceRetention\(session, folderId\)/);
  assert.match(lib,/restoreWorkspaceBackupMissingOnly/);
  assert.match(drive,/key='emprovexFileType' and value='workspace-backup'/);
  const copy=lib.slice(lib.indexOf('export async function copyExistingWorkspaceBackup'),lib.indexOf('export async function listWorkspaceBackupHistory'));
  assert.match(copy,/validateWorkspaceBackupBlob/);
  assert.match(copy,/founderCopyReservation/);
  assert.match(drive,/about\?fields=user\(emailAddress\)/);
  assert.match(drive,/export async function fetchBackupBlob[\s\S]*?alt=media/);
  assert.doesNotMatch(copy,/getDocs|getDoc\(|setDoc|buildPayload|restoreWorkspace/);
});

test('reservation failure after original save is retried by original ID without recreating backup',async()=>{
  const m=mock({unreserved:true,reserveFails:true});
  await assert.rejects(copyValidatedBackup(input(m)),/reservation unavailable/);
  assert.equal(m.calls.filter(c=>c.method==='POST').length,0);
  const result=await copyValidatedBackup(input(m));
  assert.equal(result.sourceId,sourceId);
  assert.deepEqual(m.payloads.get(result.copyId),bytes);
  assert.equal(m.calls.filter(c=>c.method==='POST').length,1);
  assert.equal(m.original.appProperties[COPY_REQUEST_PROPERTY],'1');
  assert.equal(m.original.appProperties[COPY_ID_PROPERTY],undefined);
});
test('two simultaneous sessions converge on one reserved copy ID',async()=>{
  const m=mock({unreserved:true});
  const both=await Promise.all([copyValidatedBackup(input(m)),copyValidatedBackup(input(m))]);
  assert.equal(both[0].copyId,both[1].copyId);
  assert.equal([...m.files.values()].filter(f=>f.appProperties?.emprovexOriginalBackupId===sourceId).length,1);
  assert.deepEqual(m.payloads.get(both[0].copyId),bytes);
});
test('lost publication confirmation is recovered without another copy or rewrite',async()=>{
  const m=mock({unreserved:true,lostFinalize:true});
  await assert.rejects(copyValidatedBackup(input(m)),/lost finalize/);
  await copyValidatedBackup(input(m));
  assert.equal(m.calls.filter(c=>c.method==='POST').length,1);
  assert.equal(m.calls.filter(c=>c.method==='PATCH').length,1);
});
test('invalid original envelope never reaches reservation or copy',async()=>{
  const m=mock({invalidOriginal:true});
  await assert.rejects(copyValidatedBackup(input(m)),/invalid original/);
  assert.equal(m.calls.some(c=>c.path.includes('generateIds')||c.method==='POST'),false);
});
test('duplicate links or linked file moved to another folder block new copy',async()=>{
  for(const moved of [true,false]){
    const m=mock({unreserved:true});
    const result=await copyValidatedBackup(input(m));
    const existing=m.files.get(result.copyId);
    if(moved)existing.parents=['other_folder'];
    else m.files.set('second_copy',{...existing,id:'second_copy'});
    const before=m.calls.filter(c=>c.method==='POST').length;
    await assert.rejects(copyValidatedBackup(input(m)));
    assert.equal(m.calls.filter(c=>c.method==='POST').length,before);
  }
});
test('linked legacy file is reconciled without creating a second copy',async()=>{
  const m=mock();
  const result=await copyValidatedBackup(input(m));
  await copyValidatedBackup(input(m));
  assert.equal(result.copyId,copyId);
  assert.equal(m.calls.filter(c=>c.method==='POST').length,1);
});

test('passive display recognizes a verified copy by Drive checksums without downloading or writing',async()=>{
  const m=mock();
  const result=await copyValidatedBackup(input(m));
  for(const key of [sourceId,result.copyId]){
    const file=m.files.get(key);
    file.size=String(bytes.length);
    file.sha256Checksum=result.sha256;
  }
  m.calls.length=0;
  assert.equal(await inspectBackupCopy(input(m)),'verified');
  assert.ok(m.calls.every(c=>c.method==='GET'&&!c.path.includes('alt=media')&&!c.path.includes('generateIds')));
  m.files.get(result.copyId).sha256Checksum='0'.repeat(64);
  await assert.rejects(inspectBackupCopy(input(m)),/Integridade/);
  assert.ok(m.calls.every(c=>c.method==='GET'&&!c.path.includes('alt=media')));
});
test('passive display shows missing and pending copies without trying to create them',async()=>{
  const m=mock({loseResponse:true});
  assert.equal(await inspectBackupCopy(input(m)),'pending');
  assert.ok(m.calls.every(c=>c.method==='GET'));
  await assert.rejects(copyValidatedBackup(input(m)),/lost response/);
  m.calls.length=0;
  assert.equal(await inspectBackupCopy(input(m)),'pending');
  assert.ok(m.calls.every(c=>c.method==='GET'));
});
test('passive status fails closed on public folder or wrong workspace',async()=>{
  await assert.rejects(inspectBackupCopy(input(mock({publicFolder:true}))),/privado/);
  const m=mock();m.original.appProperties.emprovexWorkspaceId='other';
  await assert.rejects(inspectBackupCopy(input(m)),/autorizado/);
});
