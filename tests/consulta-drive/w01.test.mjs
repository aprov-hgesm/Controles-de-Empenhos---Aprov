import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {produceConsulta} from '../../lib/server/consulta-drive/projection.ts';

const fixture = JSON.parse(readFileSync(new URL('./w01-v1.json',import.meta.url)));
const policy = {enabled:true,workspaceId:'teste-w01',ug:'000001'};
const request = {...policy,referenceDate:'2026-01-05',revision:1,previousIntegral:'anterior.json'};
function db(data, edit = doc => doc) {
  return {collection(path) {
    assert.ok(path.startsWith('workspaces/teste-w01/'));
    const domain = path.split('/').at(-1);
    return {async get() {return {docs:Object.entries(data[domain] ?? {}).map(([id,row]) =>
      edit({id,ref:{path:path+'/'+id},data:()=>row},domain))};}};
  }};
}
test('contrato v1, saldo observável, legado, fontes e digest reproduzível',async () => {
  const {content,manifest} = await produceConsulta(db(fixture),policy,request);
  const data = JSON.parse(content);
  assert.equal(data.schemaVersion,1);
  assert.equal(manifest.status,'complete');
  assert.equal(manifest.sha256,createHash('sha256').update(content).digest('hex'));
  assert.equal((await produceConsulta(db(fixture),policy,request)).content,content);
  assert.equal(data.records.empenhos[0].items[0].saldoQuantidade,5);
  assert.equal(data.records.empenhos[0].items[1].saldoQuantidade,null);
  assert.equal(data.records.invoices[0].numeroNS,'NS-A');
  assert.doesNotMatch(content,/objectKey|paidAt|pagamento/);
  assert.equal(data.records.cronogramas[0].ultimoEnvioEmail.remessas[0].materiais[0].quantidade,2);
  assert.equal(data.records.auditEvents[0].operation,'ns.assign');
  for (const domain of Object.keys(fixture)) assert.deepEqual(manifest.coverage[domain],{status:'complete',count:1});
});
test('fontes vazias distinguem-se de leitura indisponível',async () => {
  assert.equal((await produceConsulta(db({}),policy,request)).manifest.coverage.invoices.count,0);
  const failed = await produceConsulta(db(fixture,(doc,d) => {if(d==='invoices') throw Error(); return doc;}),policy,request);
  assert.equal(failed.content,null);
  assert.equal(failed.manifest.lastIntegral,'anterior.json');
  assert.deepEqual(failed.manifest.coverage.invoices,{status:'unavailable',count:null});
});
test('flag, vínculo, caminho e marcador de UG',async () => {
  for (const change of [{enabled:false},{ug:'000002'},{workspaceId:'outro'}])
    await assert.rejects(produceConsulta(null,{...policy,...change},request),/não autorizado/);
  for (const edit of [doc=>({...doc,ref:{path:'outro'}}),doc=>({...doc,data:()=>({ug:'000002'})})])
    assert.equal((await produceConsulta(db(fixture,edit),policy,request)).content,null);
});
test('nova revisão exige motivo e mantém nome distinto',async () => {
  await assert.rejects(produceConsulta(db({}),policy,{...request,revision:2}),/revisão/);
  const next = await produceConsulta(db({}),policy,{...request,revision:2,revisionReason:'Correção sintética'});
  assert.match(next.manifest.file,/-r2.json$/);
});
