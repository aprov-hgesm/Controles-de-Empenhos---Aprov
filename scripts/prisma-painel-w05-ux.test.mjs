import test from 'node:test';
import assert from 'node:assert/strict';
import {group,status,matches,decimal,dateLabel,keepDrafts} from '../features/consulta-drive/painel/presentation.ts';
const row={chave:'1'.repeat(44),numero:'123',emitente:'11111111000191',resultado:'multiplos',estado:'recebida',revisao:1,candidatos:[{empenho:'NE-A'}]};
test('busca, estados e próximo passo não afirmam cadastro',()=>{
  assert.equal(group(row),'acao'); assert.equal(group({...row,resultado:'unico'}),'conferencia');
  assert.equal(group({...row,estado:'rejeitada'}),'tratadas'); assert.equal(group({...row,justificativa:'análise'}),'acao'); assert.equal(group({...row,estado:'em conferência'}),'conferencia');
  for(const q of ['123','NE-a','11.111.111/0001-91',row.chave]) assert.ok(matches(row,q));
  assert.ok(!matches(row,'inexistente')); assert.match(status({...row,resultado:'unico'}).next,/bloqueado/);
});
test('valores decimais sem arredondamento e rascunhos só da mesma revisão',()=>{
  assert.equal(decimal('12345.1234567890',true),'R$ 12.345,123456789');
  assert.equal(decimal('2.0000'),'2'); assert.equal(decimal('2.5000000000',true),'R$ 2,50'); assert.equal(decimal('—',true),'Não informado');
  assert.equal(dateLabel('2026-01-01T01:00:00Z'),'31/12/2025');
  const drafts={[row.chave]:{revision:1,value:'análise'}};
  assert.deepEqual(keepDrafts(drafts,[row]),drafts); assert.deepEqual(keepDrafts(drafts,[{...row,revisao:2}]),{});
  assert.deepEqual(keepDrafts(drafts,[{...row,estado:'rejeitada'}]),{});
});
