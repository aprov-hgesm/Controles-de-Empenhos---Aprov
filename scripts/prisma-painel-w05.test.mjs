import test from 'node:test';
import assert from 'node:assert/strict';
import { panelRequest } from '../features/consulta-drive/painel/service.ts';
import { syntheticPanel } from '../features/consulta-drive/painel/synthetic.ts';

const founder = { uid: 'ator-sintetico', workspace: 'workspace-teste', ug: 'ug-teste' };
function setup() {
  const config = { enabled: true, allowed: founder, identify: async () => founder, source: syntheticPanel() };
  return (path = '', body, overrides) => panelRequest(new Request('http://localhost/api/admin/consulta-drive' + path,
    body ? {method:'POST', body:JSON.stringify(body)} : undefined), {...config,...overrides});
}
test('flag e vínculo verificados antes de qualquer leitura ou decisão', async () => {
  const call = setup();
  assert.equal((await call('', undefined, {enabled:false})).status,404);
  for (const key of Object.keys(founder)) {
    const overrides = {identify:async () => ({...founder,[key]:'outro'})};
    for (const [url,body] of [[''],['?formato=xml'],['',{acao:'rejeitar'}],['',{acao:'confirmar'}]])
      assert.equal((await call(url,body,overrides)).status,403);
  }
});
test('detalhe, evidência e decisões concorrentes pelo manipulador HTTP', async () => {
  const call = setup();
  const [item] = await (await call()).json();
  assert.equal(item.candidatos.filter(c => c.situacao === 'compativel').length,2);
  const query = '?chave=' + item.chave + '&formato=';
  assert.match(await (await call(query+'xml')).text(),/ExemploSintetico/);
  assert.equal((await call(query+'danfe')).status,404);
  const body = {chave:item.chave,revisao:item.revisao,acao:'confirmar',motivo:'Conferência sintética'};
  assert.deepEqual(await Promise.all([call('',body),call('',body)]).then(rs=>rs.map(r=>r.status)),[409,409]);
  assert.deepEqual(await (await call()).json(),[item]);
  body.acao='revisar';
  assert.deepEqual(await Promise.all([call('',body),call('',body)]).then(rs=>rs.map(r=>r.status).sort()),[200,409]);
  body.revisao++; body.acao='rejeitar';
  assert.equal((await call('',body)).status,200);
  assert.equal((await call('',body)).status,409);
  const [updated] = await (await call()).json();
  assert.equal(updated.estado,'rejeitada'); assert.equal(updated.justificativa,body.motivo);
});

import { projectPending } from '../features/consulta-drive/painel/contracts.ts';
const fiscal = {chave: '1'.repeat(44), emitente: '11111111000191', numero: '1', itens: [{xProd:'Item A', uCom:'UN', qCom:'2', vUnCom:'5.00'}]};
const entry = {workspace:founder.workspace, ug:founder.ug, nota:fiscal, hash:'a'.repeat(64), estado:'recebida'};
const evidence = [{workspace:founder.workspace, ug:founder.ug, chave:fiscal.chave, origem:'xml-sintetico', hash:entry.hash, resultado:'XML recebido'}];
const comparison = {workspaceId:founder.workspace, ug:founder.ug, chave:fiscal.chave, hash:entry.hash, pendenciaRevisao:1, lidoEm:'2026-01-01T00:00:00Z', resultado:'unico', motivos:[], candidatos:[{empenhoId:'NE-A', revisao:1, situacao:'compativel', motivos:[], mapeamento:[{linha:1,itemId:'item-a',saldoObservado:'4',precoUnitario:'5.00'}]}]};
test('projeção exige vínculo de chave, digest, escopo, revisão e corte válido', () => {
  const project = (c, d={revisao:1}) => projectPending(founder,entry,evidence,c,d);
  assert.equal(project(comparison).resultado,'unico');
  for (const override of [{chave:'2'.repeat(44)},{hash:'b'.repeat(64)},{pendenciaRevisao:2},{ug:'outra'},{workspaceId:'outro'},{lidoEm:'inválido'},{lidoEm:'2999-01-01T00:00:00Z'}])
    assert.throws(() => project({...comparison,...override}));
  assert.throws(() => project(comparison,{revisao:2}));
});
test('origem ausente ou conflito força revisão; ambiguidade e ausência são explícitas', () => {
  const project = (refs, c=comparison, e=entry) => projectPending(founder,e,refs,c,{revisao:1});
  assert.equal(project([]).resultado,'revisao');
  assert.equal(project([...evidence,{...evidence[0],hash:'b'.repeat(64),resultado:'Conflito de conteúdo'}]).resultado,'revisao');
  assert.equal(project(evidence,comparison,{...entry,estado:'revisão manual'}).resultado,'revisao');
  for (const resultado of ['multiplos','nenhum','revisao']) {
    const row=project(evidence,{...comparison,resultado});
    assert.equal(row.resultado,resultado);
    assert.ok(row.conflitos.length);
  }
});
test('configuração vazia, chaves e revisões inválidas falham antes da fonte', async () => {
  const call=setup();
  const source={list(){assert.fail('leitura indevida');},evidence(){assert.fail('download indevido');},decide(){assert.fail('gravação indevida');}};
  const allowed={...founder,ug:''};
  assert.equal((await call('',undefined,{allowed,identify:async()=>allowed,source})).status,403);
  assert.equal((await call('?formato=xml&chave=../fora',undefined,{source})).status,400);
  for (const revisao of [0,-1,1.5]) assert.equal((await call('',{acao:'revisar',chave:fiscal.chave,revisao,motivo:'teste'},{source})).status,400);
  assert.equal((await call('',{acao:'rejeitar',chave:'inválida',revisao:1,motivo:'teste'},{source})).status,400);
});

test('metadados de apresentação preservam fonte fiscal e linha mapeada', () => {
  const row=projectPending(founder,{...entry,nota:{...fiscal,data:'2026-01-01T08:00:00-03:00',total:'10.00'}},evidence,comparison,{revisao:1});
  assert.equal(row.emitente,fiscal.emitente);
  assert.equal(row.emissao,'2026-01-01T08:00:00-03:00');
  assert.equal(row.total,'10.00');
  assert.equal(row.candidatos[0].linha,1);
});

test('correção exige fundador, revisão e conferência explícita; não chama confirmação',async()=>{
 const call=setup();let changes=0;
 const source={...syntheticPanel(),async correct(scope,id,rev,metadata,reason){assert.deepEqual(scope,founder);assert.equal(rev,1);assert.equal(reason,'Conferido');changes++;return true;},confirm(){assert.fail('baixa indevida');}};
 const body={acao:'corrigir',chave:fiscal.chave,revisao:1,motivo:'Conferido',metadata:{reviewed:true,seriesVerified:true}};
 assert.equal((await call('',body,{source,identify:async()=>({...founder,uid:'outro'})})).status,403);
 assert.equal((await call('',{...body,metadata:{reviewed:true}},{source})).status,400);
 assert.equal((await call('',{...body,revisao:0},{source})).status,400);
 assert.equal((await call('',body,{source})).status,200);assert.equal(changes,1);
});
