// Read-only preparation: never sends mail, saves a schedule or decrements a balance.
import {createHash} from 'node:crypto';
import type {CronogramaEmpenho,CronogramaEntregaColuna,Empenho} from '../../types';
import {buildCronogramaPdf} from '../../../features/cronogramas/domain/buildCronogramaPdf';
import {snapshotCronogramaRemessas,dateOnly,listSentCronogramas} from '../../../features/cronogramas/domain/cronogramaDeliveryTracking';
import {resolveInstitutionalDocumentIdentity} from '../../institutionalDocumentProfile';
import {FiscalFirestore,fiscalEmulator,requireFiscal} from './fiscalFirestore';
import {registeredEmpenhoPdf} from './empenhoPdfDownload';

const validId=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(s);
const digest=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex');
const decimal=(n:unknown)=>{
  requireFiscal(typeof n==='number'&&Number.isFinite(n)&&n>=0&&/^\d{1,15}(\.\d{1,10})?$/.test(String(n)),422,'Quantidade inválida ou fora da precisão suportada.');
  const [a,b='']=String(n).split('.');return BigInt(a+b.padEnd(10,'0'));
};
const dateLabel=(s?:string)=>dateOnly(s)?.split('-').reverse().join('/')||'Não informado';
function label(v:unknown,max:number,required=false){
  requireFiscal(typeof v==='string'&&v.length<=max&&!/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(v)&&(!required||!!v.trim()),422,'Texto do cronograma inválido.');
  return v.trim();
}
function enabled(){requireFiscal(fiscalEmulator(),409,'Cronogramas externos restritos à homologação isolada.');}
export async function readCronogramaContext(db:FiscalFirestore,empenho:unknown){
  enabled();requireFiscal(validId(empenho),422,'Empenho inválido.');
  const emp=(await db.get(db.path('empenhos',empenho)))?.data as Empenho|undefined;
  requireFiscal(emp?.id===empenho&&Array.isArray(emp.items),404,'Empenho não localizado.');
  const stored=(await db.get(db.path('cronogramas',empenho)))?.data as CronogramaEmpenho|undefined;
  requireFiscal(!stored||stored.empenhoId===empenho,409,'Cronograma fora do vínculo.');
  const sent=stored?listSentCronogramas([stored]):[];
  return {emp,stored,sent};
}
export function validateCronogramaDraft(emp:Empenho,body:unknown){
  const v=body as {empenhoRevision?:unknown;colunas?:unknown;distribuicao?:unknown;localEntrega?:unknown;horarioEntrega?:unknown;observacoes?:unknown;responsavelNome?:unknown;responsavelCargo?:unknown};
  requireFiscal(v&&Number.isSafeInteger(v.empenhoRevision)&&v.empenhoRevision===(emp.revision??0),409,'Saldo ou revisão do empenho mudou. Consulte novamente.');
  requireFiscal(['Ativo','Urgente','Sem Movimentação'].includes(emp.status),409,'Empenho não disponível para programar.');
  requireFiscal(Array.isArray(v.colunas)&&v.colunas.length>=1&&v.colunas.length<=24,422,'Informe de uma a 24 remessas.');
  const ids=new Set<string>();
  const cols:CronogramaEntregaColuna[]=v.colunas.map(c=>{
    requireFiscal(c&&validId(c.id)&&!ids.has(c.id)&&typeof c.dataPrevista==='string'&&dateOnly(c.dataPrevista)===c.dataPrevista,422,'Identificador ou data da remessa inválida.');
    ids.add(c.id);return {id:c.id,titulo:label(c.titulo,100,true),dataPrevista:c.dataPrevista};
  });
  const d=v.distribuicao;
  requireFiscal(d&&typeof d==='object'&&!Array.isArray(d)&&Array.isArray(emp.items)&&emp.items.length<=500,422,'Distribuição inválida.');
  const items=new Set(emp.items.map(i=>i.id));
  requireFiscal(items.size===emp.items.length&&Object.keys(d).every(k=>items.has(k)),422,'Item não pertence ao empenho.');
  const pairs:Record<string,number>[]=[];let positive=false;
  for(const i of emp.items){
    const row=(d as Record<string,unknown>)[i.id]??{};
    requireFiscal(row&&typeof row==='object'&&!Array.isArray(row)&&Object.keys(row).every(k=>ids.has(k)),422,'Remessa não informada.');
    const values=Object.fromEntries(cols.map(c=>[c.id,(row as Record<string,unknown>)[c.id]??0])) as Record<string,number>;
    const sum=Object.values(values).reduce((acc,n)=>acc+decimal(n),BigInt(0));
    const remaining=decimal(i.quantity)-decimal(i.received);
    requireFiscal(remaining>=BigInt(0)&&sum<=remaining,409,'Quantidade programada excede o saldo do item '+i.id+'.');
    if(sum>BigInt(0))positive=true;
    pairs.push(values);
  }
  requireFiscal(positive,422,'Cronograma sem quantidade a entregar.');
  const distribuicao=Object.fromEntries(emp.items.map((i,index)=>[i.id,pairs[index]]));
  return {cols,distribuicao,localEntrega:label(v.localEntrega??'',300),horarioEntrega:label(v.horarioEntrega??'',300),observacoes:label(v.observacoes??'',1000),responsavelNome:label(v.responsavelNome??'',100),responsavelCargo:label(v.responsavelCargo??'',100)};
}
export async function prepareCronogramaPreview(db:FiscalFirestore,request:Request,body:unknown){
  enabled();
  const input=body as {empenho?:unknown;usarSalvo?:unknown;empenhoRevision?:unknown};
  const {emp,stored}=await readCronogramaContext(db,input?.empenho);
  const proposal=input.usarSalvo===true?{
    empenhoRevision:input.empenhoRevision,colunas:stored?.colunasEntregas,distribuicao:stored?.distribuicao,
    localEntrega:stored?.localEntrega,horarioEntrega:stored?.horarioEntrega,observacoes:stored?.observacoes,
    responsavelNome:stored?.responsavelNome,responsavelCargo:stored?.responsavelCargo
  }:body;
  const plan=validateCronogramaDraft(emp,proposal);
  // Original NE uses the already homologated private download contract from PR #574.
  const original=await registeredEmpenhoPdf(db,new Request('http://localhost/ne',{method:'POST',headers:request.headers,body:JSON.stringify({empenho:emp.id})}));
  const ne=Buffer.from(await original.arrayBuffer());
  const {doc,filename}=await buildCronogramaPdf({emp,identity:resolveInstitutionalDocumentIdentity({organizationName:'Ambiente de homologação',organizationShortName:'PRISMA',sectionName:'Teste sintético'} as Parameters<typeof resolveInstitutionalDocumentIdentity>[0]),
    cronogramaColunas:plan.cols,cronogramaDistribuicao:plan.distribuicao,cronogramaLocalEntrega:plan.localEntrega,cronogramaHorarioEntrega:plan.horarioEntrega,cronogramaObservacoes:plan.observacoes,cronogramaResponsavelNome:plan.responsavelNome,cronogramaResponsavelCargo:plan.responsavelCargo,formatDateOnly:dateLabel,documentDate:new Date().toLocaleDateString('pt-BR',{timeZone:'America/Sao_Paulo'})});
  const schedule=Buffer.from(doc.output('arraybuffer'));
  requireFiscal(schedule.length<=500000,422,'Cronograma acima do limite de homologação.');
  // A new change to saldo or original NE invalidates the prepared preview. No side effects.
  const latest=(await db.get(db.path('empenhos',emp.id)))?.data;
  requireFiscal(latest&&latest.revision===emp.revision&&JSON.stringify(latest.items)===JSON.stringify(emp.items)&&latest.notaEmpenhoPdf?.storage?.sha256===digest(ne),409,'Empenho alterado durante a preparação.');
  return {estado:'preparado',enviado:false,empenho:emp.id,empenhoRevision:emp.revision??0,fornecedor:emp.supplier,
    remessas:snapshotCronogramaRemessas(emp,plan.cols,plan.distribuicao),
    assunto:'Cronograma de Entrega - NE '+emp.id,
    anexos:[{nome:filename,sha256:digest(schedule),base64:schedule.toString('base64')},{nome:'Nota_Empenho_NE_'+emp.id+'.pdf',sha256:digest(ne),base64:ne.toString('base64')}],
    aviso:'Prévia de homologação. Nenhum e-mail enviado. Destinatário e autorização de envio ainda não homologados.'};
}
