import {createHash} from 'node:crypto';
import {extrairReferenciasNe} from '../../consulta-drive/conciliacao';
import type {Empenho} from '../../types';
import type {InboxTransport} from './inboxProcessor';
import {FiscalFirestore,requireFiscal} from './fiscalFirestore';
import {confirmFiscalReceipt,fiscalMeta,gateData} from './fiscalReceipt';
import {stageFiscalPdf} from './fiscalStage';
import {verifyDefinitivePdf} from './fiscalPdf';
import {authorizedLiveManifest,readLivePermit} from './liveIntakePermit.mjs';
import {validarNotaPreparada} from './notaPreparada.mjs';

// Invoked only after the existing scheduler identity, founder, workspace and Drive
// authorization checks. A Drive sender cannot grant this permission to itself.
export async function runAuthorizedLiveIntake(db:FiscalFirestore, transport:InboxTransport, driveToken:string, trustedPermit:unknown) {
 const permit=readLivePermit(trustedPermit);
 if(!permit)return {state:'disabled'};
 if(!(await transport.list('Entrada')).includes(permit.packageId))return {state:'absent'};
 const raw=authorizedLiveManifest(await transport.read(permit.packageId),permit,db.scope);
 requireFiscal(raw,409,'O pacote não corresponde à autorização de cadastro real.');
 const p=raw.parametros;
 const parsed=validarNotaPreparada(p.notaPreparada);
 requireFiscal(parsed.ok&&parsed.metadata?.operacaoLeitura==='venda-indicada',422,'A ficha autorizada não comprova uma compra elegível.');
 const gate=gateData((await db.get(db.path('settings','fiscalReceiptV2')))?.data,db.scope.ug);
 // Review refers to the exact, operator-approved evidence digest, not a claim
 // copied from the supplier's PDF, email or JSON.
 const metadata=fiscalMeta({...parsed.metadata,reviewed:true,seriesVerified:true},gate);
 const original=await transport.readPdf(permit.packageId,p.fileId);
 const digest=createHash('sha256').update(original.bytes).digest('hex');
 requireFiscal(digest===p.sha256,409,'PDF original divergente da autorização.');
 const rows=(await db.transaction(tx=>tx.list('empenhos'))).map(r=>r.data as Empenho);
 const reference=extrairReferenciasNe(p.empenho)[0];
 requireFiscal(reference,422,'Empenho autorizado inválido.');
 const selected=rows.filter(r=>extrairReferenciasNe(r.id)[0]===reference);
 requireFiscal(selected.length===1,409,'Empenho autorizado não localizado de forma inequívoca.');
 const empenho=selected[0];
 const revision=empenho.revision??0;
 requireFiscal(Number.isSafeInteger(revision),409,'Revisão do empenho não confirmada.');
 const request=new Request('http://localhost/d4-live',{headers:{'x-emprovex-drive-token':driveToken}});
 const form=new FormData();
 form.set('pdf',new File([new Uint8Array(original.bytes)],original.name,{type:'application/pdf'}));
 for(const [k,v] of Object.entries({emitente:metadata.emitente,serie:metadata.serie,numero:metadata.numero,empenho:empenho.id}))form.set(k,v);
 const pdf=await stageFiscalPdf(db,request,form,{existingPrivateFileId:permit.definitiveFileId});
 requireFiscal(readLivePermit(trustedPermit),409,'Autorização de cadastro real expirada.');
 const result=await confirmFiscalReceipt(db,{channel:'manual',empenho:empenho.id,empenhoRevision:revision,metadata,pdf},
   doc=>verifyDefinitivePdf(db,request,doc),undefined,'authorized-gmail');
 const key=result.invoice.recordKey;
 requireFiscal(key&&result.invoice.empenhoId===empenho.id&&result.invoice.notaFiscalPdf?.storage?.sha256===digest,409,'O registro já existe com outro vínculo ou documento.');
 await transport.writeResult(permit.packageId,{id:raw.id,operacao:raw.operacao,estado:'concluida',
   motivo:result.state==='confirmada'?'Cadastro definitivo e baixa confirmados.':'Cadastro já existente; nenhuma baixa adicional.',
   data:new Date().toISOString(),recordKey:key,dados:{empenho:empenho.id,confirmacao:result.state,baixaAdicional:result.state==='confirmada'}});
 await transport.move(permit.packageId,'Entrada','Concluídas');
 return {state:'live-completed'};
}
