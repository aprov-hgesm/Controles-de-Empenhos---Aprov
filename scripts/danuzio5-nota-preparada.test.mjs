import test from 'node:test';
import assert from 'node:assert/strict';
import {validarNotaPreparada,recuperarDadosNota} from '../lib/server/consulta-drive/notaPreparada.mjs';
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

test('ficha não transforma devolução de entrada em compra, mesmo com valores consistentes',()=>{
 const operacao={tipo:'1',finalidade:'1',natureza:'Venda de mercadorias',cfops:['5102']};
 const v2={...nf,versao:2,operacao};
 const venda=validarNotaPreparada(v2);
 assert.equal(venda.metadata.operacaoLeitura,'venda-indicada');
 assert.equal(venda.metadata.seriesVerified,false);
 for(const op of [
   {...operacao,tipo:'0',finalidade:'4',natureza:'DEVOL VENDAS COMBUSTIVEL',cfops:['1662']},
   {...operacao,finalidade:'2'},{...operacao,natureza:'Venda cancelada'},
   {...operacao,cfops:['5910']},{...operacao,cfops:[]},null,
 ]){
   const r=validarNotaPreparada({...v2,operacao:op});
   assert.ok(r.ok);assert.equal(r.metadata.operacaoLeitura,'revisar');assert.match(r.metadata.warnings[0],/Operação fiscal/);
   assert.equal(r.metadata.numero,nf.numero);
 }
 assert.equal(validarNotaPreparada(nf).metadata.operacaoLeitura,'nao-informada');
});

const servico={...nf,versao:2,serie:'',total:'250.45',itens:[{description:'Medição contratual',unit:'SV',quantity:'250.45',price:'1.00',subtotal:'250.45'}],operacao:{tipoDocumento:'NFSE',natureza:'Prestação de serviços',chaveAcesso:'1'.repeat(50)}};
test('NFS-e: sem inventar série ou CFOP; quantidade financeira exata',()=>{
 const r=validarNotaPreparada(servico);assert.ok(r.ok);assert.equal(r.metadata.serie,'NFSE');assert.equal(r.metadata.operacaoLeitura,'servico-indicado');assert.equal(r.metadata.itens[0].quantity,'250.45');assert.equal(r.metadata.reviewed,false);
 for(const patch of [{serie:'1'},{operacao:{...servico.operacao,chaveAcesso:'1'.repeat(44)}},{operacao:{...servico.operacao,cfops:['5102']}},{total:'250.46'}]){const result=validarNotaPreparada({...servico,...patch});assert.ok(!result.ok||result.metadata.operacaoLeitura!=='servico-indicado');}
 const incompatible=validarNotaPreparada({...servico,itens:[{...servico.itens[0],unit:'UN'}]});assert.equal(incompatible.metadata.operacaoLeitura,'revisar');
 const anotherPrice=validarNotaPreparada({...servico,total:'500.90',itens:[{...servico.itens[0],price:'2.00',subtotal:'500.90'}]});assert.equal(anotherPrice.metadata.operacaoLeitura,'revisar');
});
test('rejeição de ficha não apaga campos válidos e não comprova série',()=>{
 const partial=recuperarDadosNota({...servico,operacao:null,serie:'70001',itens:[...servico.itens,{...servico.itens[0],subtotal:'0.01'}]});assert.equal(partial.emitente,servico.emitente);assert.equal(partial.destinatario,servico.destinatario);assert.equal(partial.data,servico.data);assert.equal(partial.total,servico.total);assert.equal(partial.itens.length,1);assert.equal(partial.serie,undefined);assert.equal(partial.reviewed,undefined);
});
