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
