import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ensureBackupCopySetup,readBackupCopySetup} from '../lib/server/backupCopySetup.mjs';
const base={settingsUrl:'https://example.invalid/documents/backupConsultCopySettings',uid:'fixture-founder',workspaceId:'fixture-workspace',email:'founder@example.test'};
const folder=(id,extra={})=>({id,name:'Consolidado de Dados',mimeType:'application/vnd.google-apps.folder',trashed:false,ownedByMe:true,capabilities:{canAddChildren:true},...extra});
function mock({existing=[],wrongAccount=false,publicFolder=false,loseCreate=false,loseStore=false}={}){
  let doc=null,seq=0;
  const folders=new Map(existing.map(f=>[f.id,f])),calls=[];
  async function store(url,init){
    calls.push('store '+init.method);
    if(init.method==='GET')return doc?Response.json(doc):Response.json({}, {status:404});
    if(init.method==='POST'){
      if(doc)return Response.json({}, {status:409});
      doc=JSON.parse(init.body);
      if(loseStore){loseStore=false;throw Error('lost store response');}
      return Response.json(doc);
    }
    assert.equal(init.method,'PATCH');
    assert.deepEqual(Object.keys(JSON.parse(init.body).fields),['ready']);
    doc.fields.ready.booleanValue=true;return Response.json(doc);
  }
  async function request(path,init={},allowed=[]){
    const u=new URL('https://example.invalid/'+path),p=u.pathname.split('/').filter(Boolean);
    const method=init.method||'GET';calls.push(method+' '+p.join('/'));
    if(p[0]==='about')return Response.json({user:{emailAddress:wrongAccount?'other@example.test':base.email}});
    if(p[1]==='generateIds')return Response.json({ids:['folder_generated_'+(++seq)]});
    if(p.length===1&&method==='GET')return Response.json({files:[...folders.values()],incompleteSearch:false});
    if(p.length===1&&method==='POST'){
      const b=JSON.parse(init.body);
      assert.equal(u.searchParams.get('ignoreDefaultVisibility'),'true');
      assert.equal(b.name,'Consolidado de Dados');
      assert.equal(b.mimeType,'application/vnd.google-apps.folder');
      assert.equal(b.parents,undefined);
      if(folders.has(b.id)){assert.ok(allowed.includes(409));return Response.json({}, {status:409});}
      folders.set(b.id,folder(b.id));
      if(loseCreate){loseCreate=false;throw Error('lost create response');}
      return Response.json(folders.get(b.id));
    }
    if(p[2]==='permissions')return Response.json({permissions:[{type:publicFolder?'anyone':'user',role:'owner'}]});
    const f=folders.get(p[1]);
    if(!f){assert.ok(allowed.includes(404));return Response.json({}, {status:404});}
    return Response.json(f);
  }
  return {input:{...base,store,request},folders,calls,get doc(){return doc;}};
}
test('first authorized manual setup creates one private root folder; concurrent calls converge',async()=>{
  const m=mock();
  const both=await Promise.all([ensureBackupCopySetup(m.input),ensureBackupCopySetup(m.input)]);
  assert.equal(both[0],both[1]);assert.equal(m.folders.size,1);
  assert.equal((await readBackupCopySetup(m.input)).ready,true);
  assert.equal(m.doc.fields.uid.stringValue,base.uid);
  assert.equal(JSON.stringify(m.doc).includes('Token'),false);
});
test('lost responses before and after folder creation recover the pinned ID',async()=>{
  for(const option of [{loseCreate:true},{loseStore:true}]){
    const m=mock(option);
    await assert.rejects(ensureBackupCopySetup(m.input),/lost/);
    const pinned=(await readBackupCopySetup(m.input)).folderId;
    assert.equal(await ensureBackupCopySetup(m.input),pinned);
    assert.equal(m.folders.size,1);
  }
});
test('existing private folder reused without a write to Drive',async()=>{
  const m=mock({existing:[folder('existing_folder')]});
  assert.equal(await ensureBackupCopySetup(m.input),'existing_folder');
  assert.equal(m.calls.filter(x=>x==='POST files').length,0);
});
test('wrong account, public folder, ambiguity and mismatched founder fail closed',async()=>{
  for(const opt of [{wrongAccount:true},{publicFolder:true,existing:[folder('existing_folder')]},{existing:[folder('folder_1'),folder('folder_2')]}]){
    const m=mock(opt);await assert.rejects(ensureBackupCopySetup(m.input));
    assert.equal(m.calls.filter(x=>x==='POST files').length,0);
    assert.equal(m.doc,null);
  }
  const m=mock();await ensureBackupCopySetup(m.input);
  await assert.rejects(readBackupCopySetup({...m.input,uid:'another-founder'}),/MISMATCH/);
});
test('removed or invalid configured folder never creates a replacement',async()=>{
  const m=mock();const id=await ensureBackupCopySetup(m.input);
  m.folders.delete(id);
  const before=m.calls.filter(x=>x==='POST files').length;
  await assert.rejects(ensureBackupCopySetup(m.input));
  assert.equal(m.calls.filter(x=>x==='POST files').length,before);
});
