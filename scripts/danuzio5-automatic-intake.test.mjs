import assert from 'node:assert/strict';
import {test} from 'node:test';
import {automaticIntakePolicy,signAutomaticManifest,verifyAutomaticManifest} from '../lib/server/consulta-drive/automaticIntakeContract.mjs';
const owner={workspace:'workspace-teste',ug:'123456'};
const key='ab'.repeat(32), policy={enabled:true,key,maxPerRun:4};
const base={version:1,id:'nf-01',...owner,origem:'gmail',operacao:'cadastrar-nf-automaticamente',parametros:{
 fileId:'orig01',sha256:'d'.repeat(64),definitiveFileId:'final01',referenciasNe:[],notaPreparada:{versao:2,emitente:'00000000000000'}
}};
test('uma mesma configuração aceita emissores distintos e referências opcionais',()=>{
 assert.deepEqual(verifyAutomaticManifest(signAutomaticManifest({key,packageId:'pack-01',envelope:base}),policy,'pack-01',owner),base);
 const next={...base,id:'nf-02',origem:'chat',parametros:{...base.parametros,fileId:'orig02',definitiveFileId:'final02',notaPreparada:{versao:2,emitente:'11111111111111'},referenciasNe:['2026NE2']}};
 assert.deepEqual(verifyAutomaticManifest(signAutomaticManifest({key,packageId:'pack-02',envelope:next}),policy,'pack-02',owner),next);
});
test('desligado por padrão; recusa arquivo sem assinatura, alterado, replicado ou fora da UG',()=>{
 for(const v of [undefined,{...policy,enabled:false},{...policy,maxPerRun:100},{...policy,key:'invalid'}])assert.equal(automaticIntakePolicy(v),null);
 const signed=signAutomaticManifest({key,packageId:'pack-01',envelope:base});
 assert.equal(verifyAutomaticManifest(base,policy,'pack-01',owner),null);
 assert.equal(verifyAutomaticManifest(signed,policy,'pack-02',owner),null);
 assert.equal(verifyAutomaticManifest(signed,{...policy,key:'ef'.repeat(32)},'pack-01',owner),null);
 assert.equal(verifyAutomaticManifest(signed,policy,'pack-01',{...owner,ug:'654321'}),null);
 assert.equal(verifyAutomaticManifest({...signed,parametros:{...signed.parametros,definitiveFileId:'other-file'}},policy,'pack-01',owner),null);
});

test('o produtor não publica a solicitação antes de reservar o PDF definitivo',async()=>{
 const {publishAutomaticFiscalEnvelope}=await import('../ops/consulta-drive/danuzio5-automatic-envelope.mjs');
 const input={workspace:'hgesm-aprov',ug:'160416',origin:'gmail',sourceId:'origem01',packageId:'pack-03',pdf:Buffer.from('%PDF-exemplo'),note:{
  versao:2,emitente:'00000000000000',destinatario:'11111111111111',serie:'1',numero:'10',data:'2026-12-11',total:'3.00',
  itens:[{description:'Item de teste',unit:'UN',quantity:'1',price:'3.00',subtotal:'3.00'}],
  operacao:{tipo:'1',finalidade:'1',natureza:'Venda de mercadoria',cfops:['6102']}
 }};
 const calls=[];
 const writer={putVerified:async v=>{calls.push(v.name);if(v.name==='solicitacao.json')assert.ok(verifyAutomaticManifest(JSON.parse(v.bytes),policy,input.packageId,input));return 'orig01';},
  reserveDefinitive:async()=>{calls.push('reserva-final');return 'final01';}};
 assert.equal((await publishAutomaticFiscalEnvelope(input,writer,policy)).state,'submitted');
 assert.deepEqual(calls,['danfe.pdf','reserva-final','reserva-resultado.json','solicitacao.json']);
 calls.length=0;
 await assert.rejects(publishAutomaticFiscalEnvelope(input,{...writer,reserveDefinitive:async()=>null},policy));
 assert.deepEqual(calls,['danfe.pdf']);
});
