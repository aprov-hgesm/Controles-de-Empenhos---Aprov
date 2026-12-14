// Institutional producer adapter. Receives already parsed fiscal evidence, not
// arbitrary instructions/URLs from message bodies. No individual authorization.
import {createHash} from 'node:crypto';
import {prepareFiscalEnvelope} from './danuzio5-envelope.mjs';
import {validarNotaPreparada} from '../../lib/server/consulta-drive/notaPreparada.mjs';
import {automaticIntakePolicy,signAutomaticManifest,verifyPrivateDriveManifest} from '../../lib/server/consulta-drive/automaticIntakeContract.mjs';
const digest=v=>createHash('sha256').update(v).digest('hex');
const id=/^[A-Za-z0-9_-]{1,100}$/;
export async function publishAutomaticFiscalEnvelope(input,writer,privatePolicy){
 const policy=automaticIntakePolicy(privatePolicy);
 if(!policy)throw Error('Produtor fiscal não habilitado.');
 const parsed=validarNotaPreparada(input.note);
 if(!parsed.ok||!['venda-indicada','servico-indicado'].includes(parsed.metadata?.operacaoLeitura||''))return {state:'needs-review',reason:parsed.motivo||'Operação fiscal exige conferência.'};
 const prepared=prepareFiscalEnvelope({...input,dryRun:false});
 const privateDrive=policy.admission==='private-drive';
 const source={id:input.sourceId,receivedAt:input.receivedAt};
 const note=JSON.parse(JSON.stringify(input.note)),references=[...new Set(input.neRefs||[])];
 if(parsed.metadata?.operacaoLeitura==='servico-indicado'&&references.length!==1)return {state:'needs-review',reason:'NFS-e exige um empenho conferido e indicado.'};
 const base={workspace:input.workspace,ug:input.ug,origem:input.origin};
 const envelope=(fileId,definitiveFileId)=>({
  version:privateDrive?2:1,id:prepared.jobId,...base,operacao:'cadastrar-nf-automaticamente',
  ...(privateDrive?{source}:{}),
  parametros:{fileId,sha256:prepared.sha256,definitiveFileId,referenciasNe:references,notaPreparada:note}
 });
 if(privateDrive&&!verifyPrivateDriveManifest(envelope('original','definitive'),policy,prepared.packageId,input))
  return {state:'outside-scope',reason:'Origem ou metadados de procedência inválidos.'};
 const write=(name,mime,bytes)=>writer.putVerified({packageId:prepared.packageId,name,mime,bytes,sha256:digest(bytes)});
 const original=Buffer.from(prepared.original);
 const fileId=await write('danfe.pdf','application/pdf',original);
 if(typeof fileId!=='string'||!id.test(fileId))throw Error('PDF original não confirmado.');
 // The destination adapter reserves the invoice PDF as Aprov, sharing only
 // that file with the service; it must deduplicate the reservation by hash.
 const definitiveFileId=await writer.reserveDefinitive({id:prepared.jobId,sha256:prepared.sha256,bytes:Buffer.from(original)});
 if(typeof definitiveFileId!=='string'||!id.test(definitiveFileId)||definitiveFileId===fileId)throw Error('PDF definitivo privado não confirmado.');
 await write('reserva-resultado.json','application/json',prepared.reserve);
 const raw=envelope(fileId,definitiveFileId);
 const manifest=privateDrive?raw:signAutomaticManifest({packageId:prepared.packageId,key:policy.key,envelope:raw});
 const bytes=Buffer.from(JSON.stringify(manifest));
 if(bytes.length>64000)throw Error('Pacote automático acima do limite.');
 await write('solicitacao.json','application/json',bytes);
 return {state:'submitted',id:prepared.jobId};
}
