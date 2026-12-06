import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { openDanfeStore } from './danfe-store.mjs';
const scope={workspace:'teste-danfe',ug:'000001'}, another={workspace:'teste-outra',ug:'000002'};
const supplier='11111111000191', recipient='22222222000191';
const allow=(actor,s,action)=>actor==='founder'&&s.workspace===scope.workspace&&s.ug===scope.ug;
const line={description:'ITEM A',unit:'UN',quantity:2,price:500};
const meta=(numero='1',serie='1')=>({emitente:supplier,destinatario:recipient,numero,serie,data:'2026-01-01',total:'10.00',itens:[line],seriesVerified:true,reviewed:true});
const pdf=tag=>Buffer.from('%PDF-1.4\n'+tag+'\n%%EOF');
function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'prisma-danfe-test-')),path=join(dir,'test.sqlite');
 const store=openDanfeStore(path,allow,recipient);
 store.seedBalance('founder',scope,{empenho:'NE-A',item:'A',unit:'UN',price:500,supplier,description:'ITEM A',available:3});
 t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});return {store,path};
}
const manual=(metadata=meta(),bytes=pdf('manual'))=>({channel:'manual',metadata,empenho:'NE-A',items:[{id:'A',...line}],pdf:bytes});
const imported=(id,revision=1)=>({channel:'import',queueId:id,revision,empenho:'NE-A',items:[{id:'A',...line}]});
if(!isMainThread){
 const db=openDanfeStore(workerData.path,allow,recipient);
 try{parentPort.postMessage(db.register('founder',scope,workerData.command));}
 catch(e){parentPort.postMessage({error:e.message});}finally{db.close();}
}else{
 test('Gmail PDF e foto PDF: reenvio, XML opcional e retenção depois da confirmação',t=>{
  const {store}=setup(t);const bytes=pdf('gmail');
  const first=store.ingest('founder',scope,{origin:'gmail-pdf',bytes,metadata:meta()});
  const replay=store.ingest('founder',scope,{origin:'foto-pdf',bytes,metadata:meta()});
  assert.equal(replay.id,first.id);assert.equal(store.inspect('founder',scope).queue.length,1);
  assert.equal(store.inspect('founder',scope).evidence.length,2);
  assert.equal(store.register('founder',scope,manual()).state,'revisão manual');
  const confirmed=store.register('founder',scope,imported(first.id));
  assert.equal(confirmed.state,'confirmada');
  assert.deepEqual(store.download('founder',scope,confirmed.identity),bytes);
  assert.equal(store.inspect('founder',scope).balances[0].available,1);
  assert.equal(store.register('founder',scope,manual()).state,'revisão manual');
  assert.throws(()=>store.download('other',scope,confirmed.identity),/negado/);
  assert.throws(()=>store.download('founder',another,confirmed.identity),/negado/);
 });
 test('manual primeiro, import depois e colisão de série',t=>{
  const {store}=setup(t);const first=store.register('founder',scope,manual());
  assert.equal(first.state,'confirmada');assert.deepEqual(store.download('founder',scope,first.identity),pdf('manual'));
  const duplicate=store.ingest('founder',scope,{origin:'foto-pdf',bytes:pdf('foto'),metadata:meta()});
  assert.equal(duplicate.state,'revisão manual');assert.deepEqual(duplicate.existing,[first.identity]);
  const series=store.ingest('founder',scope,{origin:'gmail-pdf',bytes:pdf('serie'),metadata:meta('1','2')});
  assert.equal(series.state,'recebida');
  const unreadable=store.ingest('founder',scope,{origin:'foto-pdf',bytes:pdf('ilegivel'),metadata:{...meta(),serie:''}});
  assert.equal(unreadable.state,'revisão manual');
  assert.equal(store.inspect('founder',scope).receipts.length,1);
 });
 test('PDF divergente da mesma identidade e XML conflitante exigem revisão',t=>{
  const {store}=setup(t);const first=store.ingest('founder',scope,{origin:'gmail-pdf',bytes:pdf('a'),metadata:meta()});
  const conflict=store.ingest('founder',scope,{origin:'foto-pdf',bytes:pdf('b'),metadata:{...meta(),total:'20.00'}});
  assert.equal(conflict.id,first.id);assert.equal(conflict.state,'revisão manual');
  assert.throws(()=>store.register('founder',scope,imported(first.id)),/revisão/);
  const third=store.ingest('founder',scope,{origin:'gmail-pdf',bytes:pdf('c'),metadata:meta('3'),xml:meta('4')});
  assert.equal(third.state,'revisão manual');
  assert.equal(store.inspect('founder',scope).receipts.length,0);
 });
 test('rollback de documento, saldo, NF e fila em cada falha',t=>{
  const {store}=setup(t);
  const first=store.ingest('founder',scope,{origin:'foto-pdf',bytes:pdf('original'),metadata:meta()});
  const before=store.inspect('founder',scope);
  for(const point of ['before-write','after-balance','after-receipt','after-queue']){
   assert.throws(()=>store.register('founder',scope,imported(first.id),point),/injetada/);
   assert.deepEqual(store.inspect('founder',scope),before);
  }
  assert.equal(store.register('founder',scope,imported(first.id)).state,'confirmada');
 });
 test('concorrência real: duas conexões, duas NFs disputam o mesmo saldo',async t=>{
  const {store,path}=setup(t);
  const run=command=>new Promise((resolve,reject)=>{const worker=new Worker(new URL(import.meta.url),{workerData:{path,command}});worker.once('message',resolve);worker.once('error',reject);});
  const results=await Promise.all([run(manual(meta('1'))),run(manual(meta('2')))]);
  assert.equal(results.filter(x=>x.state==='confirmada').length,1);
  assert.equal(results.filter(x=>/Saldo/.test(x.error||'')).length,1);
  assert.equal(store.inspect('founder',scope).balances[0].available,1);
 });
 test('concorrência real: reenvio da mesma identidade entre conexões',async t=>{
  const {store,path}=setup(t);
  const run=command=>new Promise((resolve,reject)=>{const worker=new Worker(new URL(import.meta.url),{workerData:{path,command}});worker.once('message',resolve);worker.once('error',reject);});
  const results=await Promise.all([run(manual()),run(manual())]);
  assert.equal(results.filter(x=>x.state==='confirmada').length,1);
  assert.equal(results.filter(x=>x.state==='revisão manual').length,1);
  assert.equal(store.inspect('founder',scope).receipts.length,1);
 });
}
