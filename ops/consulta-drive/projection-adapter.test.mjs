import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createProjectionProducer } from './projection-adapter.mjs';
import { run, hash } from './job.mjs';
const fixture=JSON.parse(readFileSync(new URL('../../tests/consulta-drive/w01-v1.json',import.meta.url)));
const scheduled='2026-12-05T01:00:00Z', now=Date.parse(scheduled)+1000;
function setup() {
  const scope={founder:'founder-synthetic',workspace:'teste-w01',ug:'000001',input:'in',output:'out'};
  let policy={...scope,enabled:true}, unavailable=false, failManifest=false, corrupt=false, reads=0, ids=0;
  const db={collection(path){assert.ok(path.startsWith('workspaces/teste-w01/'));reads++;
    return {async get(){const domain=path.split('/').at(-1);if(unavailable&&domain==='invoices')throw Error('timeout');
      return {docs:Object.entries(fixture[domain]??{}).map(([id,row])=>({id,ref:{path:path+'/'+id},data:()=>row}))};}};
  }};
  const producer=createProjectionProducer({db,readPolicy:async()=>policy,now:()=>new Date(now)});
  const records=new Map(), files=new Map(), order=[];
  const deps={enabled:true,async load(){return {scope,...producer,
    produce:async req=>{const value=await producer.produce(req);return corrupt?{...value,canonicalContent:value.canonicalContent+' '}:value;},
    journal:{read:async key=>records.get(key),reserve:async(key,value)=>{if(!records.has(key))records.set(key,value);return records.get(key);}},
    drive:async()=>({folder:async(id,name)=>assert.equal(id,name==='Entrada'?'in':'out'),ids:async()=>['data'+ ++ids,'manifest'+ids],
      async put(id,folder,name,bytes){assert.equal(folder,'out');if(failManifest&&name.endsWith('-manifest.json'))throw Error('falha sintética');
        if(files.has(id))assert.equal(files.get(id).bytes,bytes);files.set(id,{name,bytes});order.push(name);}})
  };}};
  return {scope,deps,records,files,order,producer,readCount:()=>reads,deny:()=>{policy={...policy,ug:'000002'};},
    partial:()=>{unavailable=true;},fail:value=>{failManifest=value;},corrupt:()=>{corrupt=true;}};
}
test('W01 real -> W02: preserva bytes, ordem, concorrência, replay e revisão',async()=>{
 const s=setup();s.fail(true);
 await assert.rejects(run(scheduled,s.deps,now),/falha sintética/);assert.equal(s.files.size,1);
 s.fail(false);
 await Promise.all([run(scheduled,s.deps,now),run(scheduled,s.deps,now)]);
 assert.equal(s.files.size,2);assert.equal(s.records.size,1);
 const [data,manifest]=[...s.files.values()];const m=JSON.parse(manifest.bytes);
 assert.equal(m.sha256,hash(data.bytes));assert.equal(m.file,data.name);assert.equal(m.lastIntegral,data.name);
 assert.equal(m.workspace,'teste-w01');assert.equal(m.counts.empenhos,1);
 assert.equal(JSON.parse(data.bytes).records.empenhos[0].items[0].saldoQuantidade,5);
 assert.ok(s.order.at(-1).endsWith('-manifest.json'));
 s.scope.correction={referenceDate:'2026-12-04',revision:2,reason:'Revisão sintética'};
 await run(scheduled,s.deps,now);assert.equal(s.files.size,4);
 const rev=[...s.files.values()].find(x=>x.name.endsWith('-r2.json'));assert.equal(JSON.parse(rev.bytes).revision,2);
});
test('W01 real -> W02: escopo negado, fonte parcial e digest inválido não publicam',async()=>{
 const denied=setup();denied.deny();await assert.rejects(run(scheduled,denied.deps,now),/ESCOPO_NEGADO/);assert.equal(denied.readCount(),0);
 const partial=setup();partial.partial();await assert.rejects(run(scheduled,partial.deps,now),/PROJECAO_INCOMPLETA/);assert.equal(partial.files.size,0);
 const corrupt=setup();corrupt.corrupt();await assert.rejects(run(scheduled,corrupt.deps,now),/DIGEST_DIVERGENTE/);assert.equal(corrupt.records.size,0);
});
