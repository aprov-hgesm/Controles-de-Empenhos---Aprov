import type {InboxTransport,Result} from './inboxProcessor';
import {FiscalError,FiscalFirestore} from './fiscalFirestore';
import {gateData} from './fiscalReceipt';
import {confirmPreparedIntake} from './liveIntake';
import {automaticIntakePolicy,verifyAutomaticManifest,verifyPrivateDriveManifest} from './automaticIntakeContract.mjs';
import {cursorBatch} from './d4Contracts.mjs';
import {recordAutomaticException} from './automaticException';
import {randomUUID} from 'node:crypto';

// Admission is either signed or bound to the verified private institutional Drive.
// This function is invoked only by the authorized scheduler runtime.
export async function runAutomaticIntake(db:FiscalFirestore,transport:InboxTransport,driveToken:string,rawPolicy:unknown) {
 const policy=automaticIntakePolicy(rawPolicy);
 if(!policy)return {state:'disabled',processed:0};
 const pending=await transport.list('Entrada');
 gateData((await db.get(db.path('settings','fiscalReceiptV2')))?.data,db.scope.ug);
 const start=Date.now(),lease=randomUUID(),path=db.path('integrationRequests','d4-automatic-cycle');
 const cursor=await db.transaction(async tx=>{
  const [current]=await tx.getMany([path]);
  if(Number(current?.data.leaseUntil)>start)return null;
  const data=current?.data||{};
  tx.put(path,{...data,lease,leaseUntil:start+300000});
  return String(data.cursor||'');
 });
 if(cursor===null)return {state:'busy',processed:0};
 let nextCursor=cursor,processed=0,lastState='success';
 try {
  for(const packageId of cursorBatch(pending,cursor,10)){
   if(processed>=policy.maxPerRun||Date.now()>start+60000)break;
   nextCursor=packageId;
   try{
    const manifest=await transport.read(packageId);
    const raw=policy.admission==='private-drive'
      ?verifyPrivateDriveManifest(manifest,policy,packageId,db.scope)
      :verifyAutomaticManifest(manifest,policy,packageId,db.scope);
    if(!raw)continue;
    processed++;
    const provenance=raw.source?{sourceId:raw.source.id,receivedAt:raw.source.receivedAt,
     ...(raw.origem==='gmail'?{gmailUrl:'https://mail.google.com/mail/u/?authuser=aprov1hgesm%40gmail.com#all/'+raw.source.id}:{})}:{};
    const common={id:raw.id,operacao:raw.operacao,data:new Date().toISOString()};
    let response:Result;
    try{
     if(raw.operacao==='registrar-pendencia-fiscal')throw new FiscalError(422,raw.parametros.motivo);
     const result=await confirmPreparedIntake(db,transport,driveToken,{
      packageId,definitiveFileId:raw.parametros.definitiveFileId,evidence:raw.parametros,
      references:raw.parametros.referenciasNe,origin:raw.origem
     });
     response={...common,estado:'concluida',recordKey:result.recordKey,
      motivo:result.state==='confirmada'?'Cadastro definitivo e baixa confirmados.':'Nota já cadastrada. Nenhuma baixa adicional.',
      dados:{empenho:result.empenho,confirmacao:result.state,...provenance}};
    }catch(e){
     // Keep infrastructure, gate and concurrency failures in Entrada for retry.
     // Never log the document, token or full upstream response.
     if(!(e instanceof FiscalError)||!['Saldo insuficiente.','PDF original divergente da ficha.','NF existente com outra evidência ou empenho. Confira o cadastro anterior.','O empenho da nota já cadastrada diverge da referência recebida.','Vínculo do empenho exige revisão.','Itens, unidades, preços ou saldo exigem revisão.'].includes(e.message)&&
       e.status!==422&&!['Numeração existente ou série histórica não comprovada. Revisar.','Outra pendência com identidade divergente ou ambígua exige revisão.','NF existente com divergência fiscal; revisar.','PDF já vinculado a outra identidade fiscal.','Empenho ou fornecedor divergente.','Empenho não elegível.','Total da NF diverge da soma dos itens.','PDF já reservado para outra identidade ou vínculo. Revisar.','Arquivo reservado não é uma cópia privada do PDF autorizado.'].includes(e.message)&&!(e.status===409&&e.message.includes('empenho')&&!/alterad|revisão.*vencida|configuração|exclusão/i.test(e.message)))throw e;
     const reason=e.message.slice(0,240);
     await recordAutomaticException(db,transport,packageId,raw,reason);
     response={...common,estado:'pendente',motivo:reason,dados:{numero:typeof raw.parametros.notaPreparada?.numero==='string'?raw.parametros.notaPreparada.numero:(raw.parametros.numero||''),referenciasNe:raw.parametros.referenciasNe||[],...provenance}};
    }
    await transport.writeResult(packageId,response);
    await transport.move(packageId,'Entrada',response.estado==='concluida'?'Concluídas':'Pendentes');
   }catch{
    lastState='retry';
   }
  }
  return {state:lastState,processed};
 }finally{
  await db.transaction(async tx=>{
   const [current]=await tx.getMany([path]);
   if(current?.data.lease===lease)tx.put(path,{...current.data,leaseUntil:0,cursor:nextCursor,lastState,lastAt:new Date().toISOString()});
  });
 }
}
