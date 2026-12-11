import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareFiscalEnvelope,publishFiscalEnvelope} from '../ops/consulta-drive/danuzio5-envelope.mjs';
const args={workspace:'hgesm-aprov',ug:'160416',packageId:'pack-fixture',origin:'gmail',sourceId:'mensagem-anexo-fixture',gmailThreadId:'1a00000000000020',
 neRefs:['2026NE207'],pdf:Buffer.from('%PDF-fixture'),
 note:{versao:1,emitente:'00000000000000',destinatario:'11111111111111',serie:'1',numero:'4001',data:'2026-12-11',total:'30.00',
 itens:[{description:'Arroz',unit:'UN',quantity:'3',price:'10.00',subtotal:'30.00'}]}};

test('remetente grava original, reserva e ficha por último, com digest e ID verificado',async()=>{
 const p=prepareFiscalEnvelope(args),written=[];
 const out=await publishFiscalEnvelope(p,{putVerified:async v=>{written.push(v);return v.name==='danfe.pdf'?'drive-danfe':'drive-json';}});
 assert.deepEqual(written.map(x=>x.name),['danfe.pdf','reserva-resultado.json','solicitacao.json']);
 const envelope=JSON.parse(written.at(-1).bytes);
 assert.equal(envelope.parametros.fileId,'drive-danfe');
 assert.equal(envelope.parametros.sha256,out.sha256);
 assert.equal(envelope.parametros.gmailThreadId,args.gmailThreadId);
 assert.deepEqual(envelope.parametros.notaPreparada,args.note);
 assert.equal(JSON.parse(written[1].bytes).packageId,args.packageId);
 assert.equal(prepareFiscalEnvelope({...args,neRefs:[]}).jobId,p.jobId,'reler a mesma origem não cria outro pedido');
});

test('falha na entrega do PDF ou na reserva não publica ficha incompleta',async()=>{
 for(const failAt of ['danfe.pdf','reserva-resultado.json']){
  const p=prepareFiscalEnvelope(args),written=[];
  await assert.rejects(publishFiscalEnvelope(p,{putVerified:async v=>{written.push(v.name);if(v.name===failAt)throw new Error('Drive indisponível');return 'drive-danfe';}}),/indisponível/);
  assert.ok(!written.includes('solicitacao.json'));
 }
 for(const x of [{ug:'160417'},{origin:'chat'},{gmailThreadId:'https://example.test'},{note:{...args.note,total:'99.00'}}]){
  assert.throws(()=>prepareFiscalEnvelope({...args,...x}));
 }
});

test('a simulação usa operação isolada e não confunde seu identificador com o pré-cadastro',()=>{
 const shadow=prepareFiscalEnvelope({...args,dryRun:true});
 assert.equal(JSON.parse(shadow.manifest('file-test')).operacao,'simular-entrada-fiscal');
 assert.notEqual(shadow.jobId,prepareFiscalEnvelope(args).jobId);
});
