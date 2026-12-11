// Single orchestration layer; no financial confirmation or mail-send operation is exposed.
import {createHash,randomUUID} from 'node:crypto';
import {FiscalFirestore,FiscalError,fiscalEmulator,requireFiscal,type Data} from './fiscalFirestore';
import {ingestDemoPdf,ingestOperationalPdf,operationalInboxEnabled,ingestPreviewPdf,previewInboxEnabled} from './fiscalIntake';
import {registeredEmpenhoPdf} from './empenhoPdfDownload';
import {registeredFiscalPdf,verifyDefinitivePdf} from './fiscalPdf';
import {normalizeSupplierCnpj,normalizeInvoiceNumber} from '../../invoiceIdentity';
import {prepareCronogramaPreview,readCronogramaContext} from './cronogramaPreview';
import {validarNotaPreparada} from './notaPreparada.mjs';
import {conciliarEntradaFiscal} from '../../consulta-drive/conciliacao';
import type {Empenho} from '../../types';

export type Destination='Concluídas'|'Pendentes';
export type DocumentOutput={nome:string;sha256:string;base64:string};
export type Result={id:string;operacao:string;estado:'concluida'|'pendente';motivo:string;data:string;queueId?:string;recordKey?:string;dados?:unknown;anexos?:DocumentOutput[]};
export interface InboxTransport {
  // Lists only private request packages, not all PDFs or all files in the Drive.
  list(folder:'Entrada'|'Pendentes'):Promise<string[]>;
  read(packageId:string):Promise<unknown>;
  readPdf(packageId:string,fileId:string):Promise<{bytes:Buffer;name:string}>;
  // Idempotent result write, with output PDFs as separate files. The result is committed last.
  writeResult(packageId:string,result:Result):Promise<void>;
  // Repeated move to the same destination must succeed. Never delete input or definitive PDFs.
  move(packageId:string,from:'Entrada'|'Pendentes',to:Destination):Promise<void>;
}
const sha=(v:string|Uint8Array)=>createHash('sha256').update(v).digest('hex');
const idPattern=/^[A-Za-z0-9_-]{1,100}$/;
const hashPattern=/^[a-f0-9]{64}$/;
const now=()=>new Date().toISOString();
type CycleOptions={operational?:boolean;previewOnly?:boolean;documentOnly?:boolean;packageIds?:string[];deadline?:number};
const operations=['simular-entrada-fiscal','pre-cadastrar-nf','obter-ne','obter-nf','buscar-nf','consultar-empenho','consultar-cronograma','preparar-cronograma'] as const;
type Operation=typeof operations[number];
type Job={version:1;id:string;workspace:string;ug:string;origem:'chat'|'gmail'|'eleonor'|'drive';operacao:Operation;parametros:Data};
function canonical(v:unknown):string{
  if(v===null||typeof v==='string'||typeof v==='boolean'||typeof v==='number')return JSON.stringify(v);
  if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';
  if(v&&typeof v==='object')return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical((v as Data)[k])).join(',')+'}';
  throw new FiscalError(422,'Pedido não serializável.');
}
function validate(raw:unknown,db:FiscalFirestore):Job{
  const j=raw as Job;
  requireFiscal(j&&typeof j==='object'&&j.version===1&&typeof j.id==='string'&&idPattern.test(j.id)&&
    j.workspace===db.scope.workspace&&j.ug===db.scope.ug&&['chat','gmail','eleonor','drive'].includes(j.origem)&&
    operations.includes(j.operacao)&&j.parametros&&typeof j.parametros==='object'&&!Array.isArray(j.parametros),422,'Pedido inválido, operação não permitida ou escopo divergente.');
  requireFiscal(canonical(j).length<=64000,422,'Pedido acima do limite.');
  return j;
}
const receiptPath=(db:FiscalFirestore,id:string)=>db.path('integrationRequests',sha(id));
function reply(id:string,operacao:string,estado:Result['estado'],motivo:string,extra:Partial<Result>={}):Result{
  return {id,operacao,estado,motivo,data:now(),...extra};
}
function destination(r:Result):Destination{return r.estado==='concluida'?'Concluídas':'Pendentes';}
function errorText(e:unknown){return e instanceof FiscalError?e.message:'Operação indisponível; verificar e reenviar explicitamente.';}
async function pdfOutput(response:Response,nome:string):Promise<DocumentOutput>{
  requireFiscal(response.ok,response.status,'PDF original indisponível.');
  const bytes=Buffer.from(await response.arrayBuffer());
  requireFiscal(bytes.length>5&&bytes.length<=(fiscalEmulator()?500000:10*1024*1024)&&bytes.subarray(0,5).toString()==='%PDF-',422,'PDF inválido ou acima do limite de homologação.');
  return {nome,sha256:sha(bytes),base64:bytes.toString('base64')};
}
async function execute(db:FiscalFirestore,request:Request,j:Job,transport:InboxTransport,packageId:string,operational=false,previewOnly=false):Promise<Result>{
  const p=j.parametros;
  const sub=(body:Data)=>new Request('http://localhost/integration',{method:'POST',headers:request.headers,body:JSON.stringify(body)});
  const dryRun=j.operacao==='simular-entrada-fiscal';
  requireFiscal(!previewOnly||dryRun||j.operacao==='pre-cadastrar-nf',409,'Piloto limitado ao pré-cadastro.');
  requireFiscal(!dryRun||previewOnly,409,'Simulação disponível apenas no piloto, sem baixa.');
  if(dryRun||j.operacao==='pre-cadastrar-nf'){
    requireFiscal(typeof p.fileId==='string'&&idPattern.test(p.fileId)&&typeof p.sha256==='string'&&hashPattern.test(p.sha256),422,'PDF e hash obrigatórios.');
    const input=await transport.readPdf(packageId,p.fileId);
    requireFiscal(sha(input.bytes)===p.sha256&&(p.documentoOrigem===undefined||p.documentoOrigem==='pdf'||p.documentoOrigem==='foto'),422,'Origem ou integridade do PDF divergente.');
    const origin=p.documentoOrigem==='foto'?'foto-pdf':j.origem==='drive'?'drive-pdf':j.origem==='chat'?'chat-pdf':'gmail-pdf';
    // Only pass typed evidence from the private transport. Never accept an arbitrary URL or an instruction from a PDF/email.
    const provenance: { referenciasNe?: string[]; gmailThreadId?: string } = {};
    if (p.referenciasNe !== undefined) {
      requireFiscal(Array.isArray(p.referenciasNe) && p.referenciasNe.length <= 8 &&
        p.referenciasNe.every((ne:unknown) => typeof ne === 'string' && /^20\d{2}NE\d{1,6}$/i.test(ne)),422,'Referência de empenho inválida.');
      provenance.referenciasNe = [...new Set<string>(p.referenciasNe)];
    }
    if (p.gmailThreadId !== undefined) {
      requireFiscal(j.origem === 'gmail' && typeof p.gmailThreadId === 'string' &&
        /^[a-f0-9]{16,32}$/i.test(p.gmailThreadId),422,'Referência do Gmail inválida.');
      provenance.gmailThreadId = p.gmailThreadId;
    }
    if(p.notaPreparada!==undefined)requireFiscal(previewOnly&&(j.origem==='chat'||j.origem==='gmail'),422,'Ficha estruturada disponível apenas no piloto do Gmail/chat.');
    if(dryRun){
      requireFiscal((j.origem==='chat'||j.origem==='gmail')&&p.notaPreparada!==undefined,422,'Simulação exige ficha estruturada do Gmail ou chat.');
      requireFiscal(input.bytes.length>5&&input.bytes.subarray(0,5).toString()==='%PDF-',422,'PDF da simulação inválido.');
      const prepared=validarNotaPreparada(p.notaPreparada);
      requireFiscal(prepared.ok&&prepared.metadata,422,prepared.motivo||'Ficha inválida para simulação.');
      const m=prepared.metadata;
      const observed={numero:m.numero,origem:j.origem,baixa:false,criada:false};
      if(m.operacaoLeitura==='revisar')return reply(j.id,j.operacao,'pendente',m.warnings[0],{dados:observed});
      const candidates=await db.transaction(tx=>tx.list('empenhos'));
      const note={cnpj:m.emitente,linhas:m.itens.map((i:{description:string;unit:string;quantity:string;price:string})=>({descricao:i.description,unidade:i.unit,quantidade:i.quantity,precoUnitario:i.price}))};
      const r=conciliarEntradaFiscal(note,candidates.map(d=>d.data as Empenho),provenance.referenciasNe);
      if(r.resultado!=='unico')return reply(j.id,j.operacao,'pendente',r.motivos.join(' · ')||'Sem vínculo único; nenhuma baixa.',{dados:observed});
      const match=r.candidatos.find(c=>c.situacao==='compativel');
      return reply(j.id,j.operacao,'concluida','Simulação concluída: nenhuma NF cadastrada e nenhum saldo alterado.',{dados:{...observed,empenho:match?.empenhoId,mapeamento:match?.mapeamento}});
    }
    const r=previewOnly?await ingestPreviewPdf(db,packageId,p.fileId,{...input,origin},transport,provenance,p.notaPreparada):operational?await ingestOperationalPdf(db,packageId,p.fileId,{...input,origin},transport):await ingestDemoPdf(db,p.fileId,{...input,origin});
    if(r.state==='existente'||r.state==='confirmada')return reply(j.id,j.operacao,'concluida','NF já registrada; nenhuma nova baixa.',{recordKey:r.recordKey||undefined});
    return reply(j.id,j.operacao,'pendente',r.state==='revisão manual'?'Conferência documental necessária.':'Pré-cadastro realizado; aguarda confirmação humana.',{queueId:r.id});
  }
  if(j.operacao==='obter-ne'){
    requireFiscal(typeof p.empenho==='string'&&idPattern.test(p.empenho),422,'NE inválida.');
    return reply(j.id,j.operacao,'concluida','PDF original recuperado.',{anexos:[await pdfOutput(await registeredEmpenhoPdf(db,sub({empenho:p.empenho})),'NE_'+p.empenho+'.pdf')]});
  }
  if(j.operacao==='buscar-nf'){
    requireFiscal(Object.keys(p).every(k=>['numero','emitente','serie','fornecedor','de','ate'].includes(k))&&Object.keys(p).length>0&&Object.values(p).every(v=>typeof v==='string'&&v.trim().length>0&&v.length<=180),422,'Informe os filtros da NF.');
    const cnpj=p.emitente?normalizeSupplierCnpj(p.emitente):'',number=p.numero?normalizeInvoiceNumber(p.numero):'',name=p.fornecedor?String(p.fornecedor).trim().toLowerCase():'';
    requireFiscal(!p.emitente||cnpj.length===14,422,'CNPJ inválido.');requireFiscal(!p.numero||!!number,422,'Número inválido.');
    for(const d of [p.de,p.ate])requireFiscal(!d||/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d)),422,'Data inválida.');
    requireFiscal(!p.de||!p.ate||p.de<=p.ate,422,'Período inválido.');
    const history=await db.transaction(tx=>tx.list('invoices'));
    const rows=history.filter(({data:v})=>(!v.fiscalUg||v.fiscalUg===db.scope.ug)&&(!cnpj||normalizeSupplierCnpj(v.supplierCnpj)===cnpj)&&(!number||normalizeInvoiceNumber(v.id)===number)&&(!p.serie||String(v.fiscalSeries||'')===String(p.serie))&&(!name||String(v.supplier||'').toLowerCase().includes(name))&&(!p.de||String(v.issueDate||'')>=p.de)&&(!p.ate||String(v.issueDate||'')<=p.ate));
    requireFiscal(rows.length<=50,409,'Muitos resultados. Refine os filtros.');
    return reply(j.id,j.operacao,'concluida','Pesquisa corrente; escolha o registro exato antes de recuperar o PDF.',{dados:{observadoEm:now(),notas:rows.map(x=>({recordKey:x.path.split('/').at(-1),numero:x.data.id,serie:x.data.fiscalSeries||null,serieComprovada:x.data.fiscalSeriesVerified===true,fornecedor:x.data.supplier,cnpj:x.data.supplierCnpj,data:x.data.issueDate,empenho:x.data.empenhoId,total:x.data.totalValue,pdf:!!x.data.notaFiscalPdf,referencia:x.updateTime}))}});
  }
  if(j.operacao==='obter-nf'){
    requireFiscal(typeof p.recordKey==='string'&&/^[A-Za-z0-9_.%~-]{1,200}$/.test(p.recordKey),422,'Identificador da NF inválido.');
    return reply(j.id,j.operacao,'concluida','PDF original recuperado.',{anexos:[await pdfOutput(await registeredFiscalPdf(db,sub({recordKey:p.recordKey})),'NF_'+p.recordKey+'.pdf')]});
  }
  if(j.operacao==='consultar-empenho'){
    requireFiscal(typeof p.empenho==='string'&&idPattern.test(p.empenho)&&Object.keys(p).every(k=>k==='empenho'),422,'Informe somente o identificador da NE.');
    const row=await db.get(db.path('empenhos',p.empenho)),emp=row?.data;
    requireFiscal(row&&emp?.id===p.empenho&&Array.isArray(emp.items)&&emp.items.length<=500,404,'Empenho não localizado ou acima do limite.');
    requireFiscal(emp.items.every((i:Data)=>typeof i.quantity==='number'&&Number.isFinite(i.quantity)&&typeof i.received==='number'&&Number.isFinite(i.received)&&typeof i.unitPrice==='number'&&Number.isFinite(i.unitPrice)),409,'Dados de saldo ou preço incompletos.');
    return reply(j.id,j.operacao,'concluida','Consulta ao registro corrente, sem alteração.',{dados:{empenho:emp.id,fornecedor:emp.supplier,cnpj:emp.supplierCnpj,status:emp.status,revisao:emp.revision??0,referencia:row.updateTime,observadoEm:now(),itens:emp.items.map((i:Data)=>({id:i.id,descricao:i.name,unidade:i.unit,quantidade:i.quantity,recebido:i.received,saldo:i.quantity-i.received,precoUnitario:i.unitPrice}))}});
  }
  if(j.operacao==='consultar-cronograma'){
    const {emp,stored,sent}=await readCronogramaContext(db,p.empenho);
    return reply(j.id,j.operacao,'concluida','Saldo observado e histórico recuperados.',{dados:{empenho:emp.id,revisao:emp.revision??0,fornecedor:emp.supplier,items:emp.items.map(i=>({id:i.id,nome:i.name,unidade:i.unit,saldo:i.quantity-i.received,precoUnitario:i.unitPrice})),cronograma:stored??null,envios:sent}});
  }
  requireFiscal(!operational,422,'Preparação de cronogramas não autorizada nesta etapa.');
  const preview=await prepareCronogramaPreview(db,request,p);
  const {anexos,...dados}=preview;
  return reply(j.id,j.operacao,'concluida','Prévia preparada; nenhum e-mail enviado.',{dados,anexos});
}
// Store result before moving. Large PDF contents remain in private transport, never in the receipt.
function compact(r:Result){
  const {anexos,dados,...rest}=r;
  return {...rest,anexos:anexos?.map(({nome,sha256})=>({nome,sha256}))||[]};
}
function enabled(options?:CycleOptions){requireFiscal(fiscalEmulator()||options?.operational===true&&operationalInboxEnabled()||options?.previewOnly===true&&previewInboxEnabled(),409,'Processador não autorizado.');}
async function processPackage(db:FiscalFirestore,request:Request,transport:InboxTransport,packageId:string,operational=false,previewOnly=false,documentOnly=false){
  let raw:unknown,j:Job;
  try{raw=await transport.read(packageId);}catch(e){
    // A transport failure is not an invalid request: leave the original in Entrada for recovery.
    return {packageId,state:'retomar',motivo:errorText(e)};
  }
  if(documentOnly&&(!raw||typeof raw!=='object'||(raw as Data).version!==1||!['obter-ne','obter-nf','buscar-nf','consultar-empenho','consultar-cronograma'].includes((raw as Data).operacao)))return {packageId,state:'ignorado'};
  if(previewOnly&&(!raw||typeof raw!=='object'||!['pre-cadastrar-nf','simular-entrada-fiscal'].includes((raw as Data).operacao)))return {packageId,state:'ignorado'};
  try{j=validate(raw,db);}catch(e){
    if(previewOnly)return {packageId,state:'ignorado'};
    const r=reply(packageId,'invalida','pendente',errorText(e));
    await transport.writeResult(packageId,r);await transport.move(packageId,'Entrada','Pendentes');return {packageId,state:r.estado};
  }
  const fingerprint=sha(canonical(j)),path=receiptPath(db,j.id),owner=randomUUID();
  const claim=await db.transaction(async tx=>{
    const [old]=await tx.getMany([path]);
    if(old){
      if(old.data.fingerprint!==fingerprint||old.data.packageId!==packageId)return {state:'conflito' as const};
      if(old.data.result)return {state:'finalizado' as const,result:old.data.result as Result};
      if(Number(old.data.leaseUntil)>Date.now())return {state:'ocupado' as const};
    }
    tx.put(path,{ug:db.scope.ug,workspace:db.scope.workspace,packageId,fingerprint,owner,leaseUntil:Date.now()+300000,operacao:j.operacao});
    return {state:'novo' as const};
  });
  if(claim.state==='ocupado')return {packageId,state:'ocupado'};
  if(claim.state==='conflito'){
    const r=reply(j.id,j.operacao,'pendente','ID já utilizado em outro pedido ou conteúdo divergente.');
    await transport.writeResult(packageId,r);await transport.move(packageId,'Entrada','Pendentes');return {packageId,state:r.estado};
  }
  if(claim.state==='finalizado'){
    await transport.move(packageId,'Entrada',destination(claim.result));return {packageId,state:claim.result.estado,replay:true};
  }
  const release=()=>db.transaction(async tx=>{
      const [current]=await tx.getMany([path]);
      if(current?.data.owner===owner&&!current.data.result)tx.put(path,{...current.data,leaseUntil:0});
    }).catch(()=>undefined);
  let result:Result;
  try{result=await execute(db,request,j,transport,packageId,operational,previewOnly);}catch(e){
    if((e instanceof FiscalError&&(e.status===408||e.status===429||e.status>=500))||(e&&typeof e==='object'&&'retryable' in e&&e.retryable===true)||e instanceof TypeError){
      await release();return {packageId,state:'retomar',motivo:'Falha transitória; pedido preservado na Entrada.'};
    }
    result=reply(j.id,j.operacao,'pendente',errorText(e));
  }
  // All supported operations are read-only or idempotent intake. A future mail/send operation
  // MUST have a durable approval + external side-effect reconciliation, not this retry path.
  try{
    await transport.writeResult(packageId,result);
    await db.transaction(async tx=>{
      const [current]=await tx.getMany([path]);
      requireFiscal(current?.data.owner===owner&&current.data.fingerprint===fingerprint,409,'Processamento assumido por outro ciclo.');
      tx.put(path,{...current.data,result:compact(result),leaseUntil:0,finishedAt:now()});
    });
  }catch(e){
    // Release only our unfinished lease. All supported operations are idempotent or read-only.
    // A crash that prevents release still recovers after the bounded lease expires.
    await release();
    throw e;
  }
  await transport.move(packageId,'Entrada',destination(result));
  return {packageId,state:result.estado};
}
// The bounded window rotates with the two-minute slot, rather than permanently
// retrying the first 30 packages while later packages starve on a stable listing.
export function inboxWindow(packages:string[],at=Date.now()){
  const sorted=[...new Set(packages)].sort(),size=30;
  if(sorted.length<=size)return sorted;
  const start=(Math.floor(at/120000)*size)%sorted.length;
  return [...sorted.slice(start),...sorted.slice(0,start)].slice(0,size);
}
export async function runInboxCycle(db:FiscalFirestore,request:Request,transport:InboxTransport,options?:CycleOptions){
  enabled(options);
  const packages=options?.packageIds??await transport.list('Entrada');
  // No business database reads on an empty input folder.
  if(packages.length===0)return {verificados:0,resultados:[]};
  const results=[];
  for(const packageId of options?.packageIds??inboxWindow(packages)){
    if(options?.deadline&&Date.now()>=options.deadline)break;
    try{requireFiscal(idPattern.test(packageId),422,'Pacote inválido.');results.push(await processPackage(db,request,transport,packageId,options?.operational,options?.previewOnly,options?.documentOnly));}
    catch(e){results.push({packageId,state:'retomar',motivo:errorText(e)});}
  }
  return {verificados:results.length,resultados:results};
}
// Explicit separate reconciliation after human confirmation; not an expensive scan on an empty Entrada.
export async function reconcileInboxPending(db:FiscalFirestore,transport:InboxTransport,options?:CycleOptions,request=new Request('http://localhost/integration/reconcile',{method:'POST'})){
  requireFiscal(!options?.previewOnly,409,'Reconciliação definitiva bloqueada no piloto.');
  enabled(options);const packages=options?.packageIds??await transport.list('Pendentes'),results=[];
  for(const packageId of options?.packageIds??inboxWindow(packages)){
    if(options?.deadline&&Date.now()>=options.deadline)break;
    try{
      const j=validate(await transport.read(packageId),db);
      if(j.operacao!=='pre-cadastrar-nf')continue;
      const path=receiptPath(db,j.id),record=await db.get(path);
      if(!record||record.data.packageId!==packageId||record.data.fingerprint!==sha(canonical(j)))continue;
      const result=record.data.result as Result|undefined;
      if(!result?.queueId)continue;
      const q=await db.get(db.path('fiscalQueue',result.queueId));
      if(q?.data.ug!==db.scope.ug||q.data.state!=='confirmada'||typeof q.data.recordKey!=='string')continue;
      const invoice=await db.get(db.path('invoices',q.data.recordKey));
      requireFiscal(invoice?.data.fiscalUg===db.scope.ug&&invoice.data.recordKey===q.data.recordKey&&!!invoice.data.notaFiscalPdf,409,'Registro definitivo não comprovado.');
      await verifyDefinitivePdf(db,request,invoice.data.notaFiscalPdf);
      const done=reply(j.id,j.operacao,'concluida','NF confirmada no fluxo oficial; PDF vinculado.',{queueId:result.queueId,recordKey:q.data.recordKey});
      await transport.writeResult(packageId,done);
      await db.transaction(async tx=>{
        const [current]=await tx.getMany([path]);requireFiscal(current&&current.data.fingerprint===record.data.fingerprint&&current.data.packageId===packageId,409,'Recibo alterado.');
        tx.put(path,{...current.data,result:compact(done),finishedAt:now()});
      });
      await transport.move(packageId,'Pendentes','Concluídas');results.push({packageId,state:'concluida'});
    }catch(e){results.push({packageId,state:'retomar',motivo:errorText(e)});}
  }
  return {verificados:packages.length,resultados:results};
}
