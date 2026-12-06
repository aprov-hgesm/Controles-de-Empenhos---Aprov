import {test} from 'node:test';
import assert from 'node:assert/strict';
import {claimBackupCopyReservation} from '../lib/server/backupCopyReservation.mjs';
const base={collectionUrl:'https://example.invalid/documents/backupConsultCopyReservations',sourceId:'source_001',
  sha256:'a'.repeat(64),uid:'fixture-user',folderId:'folder_001',workspaceId:'fixture-workspace'};
function store({lost=false}={}){
  const docs=new Map(),calls=[];
  const reply=(data,status=200)=>new Response(JSON.stringify(data),{status});
  async function request(url,init){
    const u=new URL(url), key=init.method==='POST'?u.searchParams.get('documentId'):u.pathname.split('/').at(-1);
    calls.push(init.method);
    if(init.method==='GET')return docs.has(key)?reply(docs.get(key)):reply({},404);
    assert.equal(init.method,'POST');
    if(docs.has(key))return reply({},409);
    const doc=JSON.parse(init.body);
    docs.set(key,doc);
    if(lost){lost=false;throw Error('lost create response');}
    return reply(doc);
  }
  return {docs,calls,request};
}
test('atomic create-only journal resolves concurrent proposals to the winner',async()=>{
  const m=store();
  const [a,b]=await Promise.all(['candidate_01','candidate_02'].map(candidateId=>claimBackupCopyReservation({...base,request:m.request,candidateId})));
  assert.equal(a,b);assert.equal(m.docs.size,1);
  assert.ok(['candidate_01','candidate_02'].includes(a));
  assert.equal(await claimBackupCopyReservation({...base,request:m.request}),a);
});
test('lost journal write response is recovered by original ID',async()=>{
  const m=store({lost:true});
  await assert.rejects(claimBackupCopyReservation({...base,request:m.request,candidateId:'candidate_01'}),/lost create/);
  assert.equal(await claimBackupCopyReservation({...base,request:m.request}),'candidate_01');
  assert.equal(m.docs.size,1);
  assert.equal(m.calls.filter(x=>x==='POST').length,1);
});
test('missing lookup does not allocate; digest, founder and folder cannot be changed',async()=>{
  const m=store();
  assert.equal(await claimBackupCopyReservation({...base,request:m.request}),null);
  assert.equal(m.docs.size,0);
  await claimBackupCopyReservation({...base,request:m.request,candidateId:'candidate_01'});
  for(const change of [{sha256:'b'.repeat(64)},{uid:'other-founder'},{folderId:'folder_002'}]){
    await assert.rejects(claimBackupCopyReservation({...base,...change,request:m.request,candidateId:'candidate_02'}),/MISMATCH/);
  }
  assert.equal(m.docs.size,1);
});
