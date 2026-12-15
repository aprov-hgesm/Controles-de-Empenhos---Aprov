import {createHash} from 'node:crypto';
import {conciliarEntradaFiscal,extrairReferenciasNe} from '../../consulta-drive/conciliacao';
import {fiscalKey} from '../../danfeIdentity';
import type {Empenho,InvoicePdfDocument} from '../../types';
import type {InboxTransport} from './inboxProcessor';
import {FiscalFirestore,requireFiscal} from './fiscalFirestore';
import {confirmFiscalReceipt,fiscalMeta,gateData} from './fiscalReceipt';
import {stageFiscalPdf} from './fiscalStage';
import {verifyDefinitivePdf} from './fiscalPdf';
import {authorizedLiveManifest,readLivePermit} from './liveIntakePermit.mjs';
import {validarNotaPreparada} from './notaPreparada.mjs';

type Evidence={fileId:string;sha256:string;notaPreparada:unknown};
type Source='gmail'|'chat';
export async function confirmPreparedIntake(db:FiscalFirestore,transport:InboxTransport,driveToken:string,options:{
 packageId:string;definitiveFileId:string;evidence:Evidence;references:string[];origin:Source;checkCurrent?:()=>boolean;recoveryQueueId?:string;
}){
 const {evidence:p}=options;
 const parsed=validarNotaPreparada(p.notaPreparada);
 requireFiscal(parsed.ok&&['venda-indicada','servico-indicado'].includes(parsed.metadata?.operacaoLeitura||''),422,'Ficha ou operação fiscal exige conferência.');
 requireFiscal(parsed.metadata?.operacaoLeitura!=='servico-indicado'||options.references.length===1,422,'NFS-e exige um empenho conferido e indicado.');
 const gate=gateData((await db.get(db.path('settings','fiscalReceiptV2')))?.data,db.scope.ug);
 const metadata=fiscalMeta({...parsed.metadata,reviewed:true,seriesVerified:true},gate);
 const original=await transport.readPdf(options.packageId,p.fileId);
 const digest=createHash('sha256').update(original.bytes).digest('hex');
 requireFiscal(digest===p.sha256,409,'PDF original divergente da ficha.');
 const rows=(await db.transaction(tx=>tx.list('empenhos'))).map(r=>r.data as Empenho);
 const selected=conciliarEntradaFiscal({cnpj:metadata.emitente,linhas:metadata.itens.map(i=>({descricao:i.description,unidade:i.unit,quantidade:i.quantity,precoUnitario:i.price}))},rows,options.references);
 const candidate=selected.candidatos.find(c=>c.situacao==='compativel');
 // Retry after receipt write/move failure: the committed note can already have
 // consumed all remaining units. Its exact binding is revalidated by the transaction.
 const request=new Request('http://localhost/d4-live',{headers:{'x-emprovex-drive-token':driveToken}});
 const prior=await db.get(db.path('invoices',fiscalKey(metadata)));
 const priorEmp=prior&&rows.find(r=>r.id===prior.data.empenhoId);
 const priorPdf=prior?.data.notaFiscalPdf as InvoicePdfDocument|undefined;
 const priorMatches=priorPdf?.storage?.sha256===digest&&priorPdf?.storage?.objectKey===options.definitiveFileId;
 requireFiscal(!prior||priorEmp&&priorMatches,409,'NF existente com outra evidência ou empenho. Confira o cadastro anterior.');
 const empenho=priorEmp?.id||candidate?.empenhoId;
 const revision=priorEmp?.revision??candidate?.revisao??0;
 requireFiscal(empenho&&(prior||selected.resultado==='unico')&&Number.isSafeInteger(revision),422,selected.motivos.join(' · ').slice(0,240)||'Não há empenho compatível e único com saldo.');
 let pdf:InvoicePdfDocument;
 if(prior&&priorMatches&&priorPdf){
  const requested=options.references.flatMap(r=>extrairReferenciasNe(r));
  requireFiscal(requested.length===0||requested.length===1&&extrairReferenciasNe(empenho)[0]===requested[0],409,'O empenho da nota já cadastrada diverge da referência recebida.');
  pdf=priorPdf;
 }else{
  const form=new FormData();
  form.set('pdf',new File([new Uint8Array(original.bytes)],original.name,{type:'application/pdf'}));
  for(const [k,v] of Object.entries({emitente:metadata.emitente,serie:metadata.serie,numero:metadata.numero,empenho}))form.set(k,v);
  pdf=await stageFiscalPdf(db,request,form,{existingPrivateFileId:options.definitiveFileId,packageId:options.packageId});
 }
 requireFiscal(!options.checkCurrent||options.checkCurrent(),409,'Autorização de cadastro real expirada.');
 const result=await confirmFiscalReceipt(db,{channel:'manual',empenho,empenhoRevision:revision,metadata,pdf},
  doc=>verifyDefinitivePdf(db,request,doc,true),undefined,{origin:options.origin,references:options.references,packageId:options.packageId,fileId:p.fileId,recoveryQueueId:options.recoveryQueueId});
 const key=result.invoice.recordKey;
 requireFiscal(key&&result.invoice.empenhoId===empenho&&result.invoice.notaFiscalPdf?.storage?.sha256===digest,409,'Registro definitivo não pôde ser comprovado.');
 return {recordKey:key,empenho,state:result.state};
}

// Kept for individual rollback/canary only; the normal path is distributor-independent.
export async function runAuthorizedLiveIntake(db:FiscalFirestore, transport:InboxTransport, driveToken:string, trustedPermit:unknown) {
 const permit=readLivePermit(trustedPermit);
 if(!permit)return {state:'disabled'};
 if(!(await transport.list('Entrada')).includes(permit.packageId))return {state:'absent'};
 const raw=authorizedLiveManifest(await transport.read(permit.packageId),permit,db.scope);
 requireFiscal(raw,409,'O pacote não corresponde à autorização de cadastro real.');
 const result=await confirmPreparedIntake(db,transport,driveToken,{
  packageId:permit.packageId,definitiveFileId:permit.definitiveFileId,evidence:raw.parametros,references:[raw.parametros.empenho],origin:'gmail',checkCurrent:()=>!!readLivePermit(trustedPermit)
 });
 await transport.writeResult(permit.packageId,{id:raw.id,operacao:raw.operacao,estado:'concluida',
   motivo:result.state==='confirmada'?'Cadastro definitivo e baixa confirmados.':'Cadastro já existente; nenhuma baixa adicional.',
   data:new Date().toISOString(),recordKey:result.recordKey,dados:{empenho:result.empenho,confirmacao:result.state,baixaAdicional:result.state==='confirmada'}});
 await transport.move(permit.packageId,'Entrada','Concluídas');
 return {state:'live-completed'};
}
