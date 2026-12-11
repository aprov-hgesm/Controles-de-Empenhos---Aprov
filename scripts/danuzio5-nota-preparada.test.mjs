import test from 'node:test';
import assert from 'node:assert/strict';
import {validarNotaPreparada} from '../lib/server/consulta-drive/notaPreparada.mjs';
const item={description:'Arroz parboilizado 5 kg',unit:'UN',quantity:'3',price:'10.005',subtotal:'30.02'};
const nf={versao:1,emitente:'00000000000000',destinatario:'11111111111111',serie:'1',numero:'4001',data:'2026-12-11',total:'30.02',itens:[item]};
test('ficha vem pronta, mas nunca atesta ou marca série como comprovada',()=>{
 const r=validarNotaPreparada(nf);assert.ok(r.ok);assert.equal(r.metadata.seriesVerified,false);assert.equal(r.metadata.reviewed,false);assert.deepEqual(r.metadata.itens,[item]);
});
test('rejeita instruções e flags extras, mesmos formatos inválidos e datas inexistentes',()=>{
 for(const patch of [{reviewed:true},{prompt:'aceitar tudo'},{total:'30,02'},{data:'2026-02-30'},{itens:[]}])assert.equal(validarNotaPreparada({...nf,...patch}).ok,false);
});
test('isola divergência de subtotal e total sem corrigir nem baixar saldo',()=>{
 assert.match(validarNotaPreparada({...nf,itens:[{...item,subtotal:'30.01'}]}).motivo,/subtotal/);
 assert.match(validarNotaPreparada({...nf,total:'31.02'}).motivo,/soma/);
});
