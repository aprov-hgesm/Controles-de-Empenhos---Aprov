// Server-generated pilot terms only. The issuer's original PDF is never modified.
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { PDFDocument, StandardFonts, rgb, PDFName, PDFString, degrees } from 'pdf-lib';
import { createHash } from 'node:crypto';

export type Snapshot = {
  nf:string; ne:string; supplier:string; date:string; total:number; commission:string; bi:string;
  items:{description:string; unit:string; quantity:number; unitPrice:number; total:number}[];
};
export type Outcome = {termId:string; result:string; note:string};
export const resultLabel = (result:string) => ({confirmed:'Confirmado (homologação)',reservation:'Com ressalva',returned:'Devolvido',pending:'Pendente'}[result] || 'Pendente');
const money = (value:number) => value.toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const labelDate = (time:number) => new Date(time).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'});
const bytes = (doc:jsPDF) => new Uint8Array(doc.output('arraybuffer'));

function header(doc:jsPDF, title:string, subtitle:string) {
  doc.setFillColor(20,50,74); doc.rect(0,0,210,32,'F'); doc.setTextColor(255,255,255);
  doc.setFontSize(13); doc.setFont('helvetica','bold'); doc.text('EMPROVEX  |  HGeSM  •  UG 160416',12,10);
  doc.setFontSize(10); doc.text(doc.splitTextToSize(title,185),12,18);
  doc.setFontSize(8); doc.text('HOMOLOGAÇÃO — SEM EFEITO OFICIAL',12,28);
  doc.setTextColor(35,45,55); doc.setFont('helvetica','normal'); doc.setFontSize(9);
  doc.text(doc.splitTextToSize(subtitle,185),12,39);
}
function grid(doc:jsPDF, snapshot:Snapshot, y:number) {
  autoTable(doc,{startY:y,head:[['Item conforme NE','Un.','Qtd.','Unitário','Subtotal']],
    body:snapshot.items.map(item=>[item.description,item.unit,String(item.quantity),money(item.unitPrice),money(item.total)]),
    theme:'striped',headStyles:{fillColor:[20,50,74]},styles:{fontSize:9,overflow:'linebreak'},margin:{left:12,right:12}});
}
export function generateTerm(snapshot:Snapshot,batchId:string,termId:string,version:number) {
  const doc=new jsPDF();
  header(doc,'Termo de conferência — piloto de assinatura eletrônica',`Remessa ${batchId} • termo ${termId} • versão ${version}`);
  doc.setFontSize(10); const lines=doc.splitTextToSize(`NF: ${snapshot.nf} | NE: ${snapshot.ne}\nFornecedor: ${snapshot.supplier}\nEmissão: ${snapshot.date} | BI: ${snapshot.bi}\nComissão: ${snapshot.commission}\nTotal: ${money(snapshot.total)}`,185);
  doc.text(lines,12,50);grid(doc,snapshot,Math.max(82,53+lines.length*4.1));
  return bytes(doc);
}
/** Build a real-document test copy: source bytes untouched and every copy marked. */
export async function buildTestConsolidatedBase(term:Uint8Array,sources:Uint8Array[]){
  const doc=await PDFDocument.create(),font=await doc.embedFont(StandardFonts.HelveticaBold);
  for(const source of [...sources,term]){
    const loaded=await PDFDocument.load(source);
    for(const page of await doc.copyPages(loaded,loaded.getPageIndices())){
      doc.addPage(page);
      const {width,height}=page.getSize();
      const size=Math.min(19,width/34);
      page.drawText('HOMOLOGACAO - SEM EFEITO OFICIAL',{x:8,y:Math.max(12,height*.48),size,font,color:rgb(.75,.12,.12),opacity:.55,rotate:degrees(24)});
    }
  }
  return doc.save();
}
export async function signedTerm(original:Uint8Array, evidence:{name:string;role:string;time:number;key:string;strokes:number[][][];outcome:Outcome;manifestHash:string;drawingHash:string}) {
  const doc=await PDFDocument.load(original);
  const page=doc.addPage([595,842]); const font=await doc.embedFont(StandardFonts.Helvetica);
  const bold=await doc.embedFont(StandardFonts.HelveticaBold);
  const safe = (s:string) => s.replace(/[^\x20-\x7e\xa0-\xff]/g,'?');
  page.drawRectangle({x:0,y:757,width:595,height:85,color:rgb(.08,.2,.29)});
  page.drawText('EMPROVEX | Registro individual', {x:38,y:796,size:19,font:bold,color:rgb(1,1,1)});
  page.drawText('HOMOLOGAÇÃO - SEM EFEITO OFICIAL',{x:38,y:772,size:11,font,color:rgb(1,1,1)});
  let y=724;
  function line(value:string) {
    for(const section of safe(value).match(/.{1,75}/g)||['']) {page.drawText(section,{x:38,y,size:10,font}); y-=15;}
    y-=5;
  }
  line('Nome: '+evidence.name); line('Função: '+evidence.role); line('Data/hora (Brasília): '+labelDate(evidence.time));
  line('Resultado: '+resultLabel(evidence.outcome.result)); if(evidence.outcome.note)line('Ressalva: '+evidence.outcome.note);
  line('Código de verificação: '+evidence.key); line('SHA-256 do manifesto: '+evidence.manifestHash);
  line('SHA-256 do desenho: '+evidence.drawingHash);
  page.drawRectangle({x:38,y:120,width:519,height:130,borderColor:rgb(.6,.64,.7),borderWidth:1});
  for(const stroke of evidence.strokes)for(let i=1;i<stroke.length;i++){
    const pos=(p:number[])=>({x:50+p[0]*.310,y:238-p[1]*.106});
    page.drawLine({start:pos(stroke[i-1]),end:pos(stroke[i]),thickness:1.2,color:rgb(.05,.13,.25)});
  }
  page.drawText('Assinatura eletrônica registrada no Emprovex (Google + Passkey).',{x:38,y:100,size:10,font});
  page.drawText('Não é assinatura individual Gov.br, ICP-Brasil ou PAdES.',{x:38,y:82,size:10,font});
  return doc.save();
}

export type ReportRow = { batchId:string; version:number; termId:string; snapshot:Snapshot; outcome:Outcome; time?:number; key?:string; name?:string; role?:string };
export function generateReport(period:{from:string;to:string;kind:'weekly'|'fortnightly'|'monthly'}, rows:ReportRow[], reportId:string) {
  const title={weekly:'Relatório Semanal',fortnightly:'Relatório Quinzenal',monthly:'Relatório Mensal'}[period.kind]+' da Comissão de Recebimento de Gêneros';
  const doc=new jsPDF(); header(doc,title,`Período: ${period.from} a ${period.to} | Registro: ${reportId}`);
  const groups=['confirmed','reservation','returned','pending'];
  let y=52;
  for(const result of groups){
    const group=rows.filter(r=>r.outcome.result===result);
    if(!group.length)continue;
    if(y>245){doc.addPage();y=18;}
    doc.setFont('helvetica','bold');doc.setFontSize(12);doc.text(resultLabel(result),12,y); y+=5;
    autoTable(doc,{startY:y,head:[['NF / NE / fornecedor','BI / comissão / data','Item / unidade / quantidade','Valor','Lote / termo / assinatura']],
      body:group.flatMap(r=>r.snapshot.items.map((item,i)=>[
        i===0?`${r.snapshot.nf} / ${r.snapshot.ne}\n${r.snapshot.supplier}`:'',
        i===0?`${r.snapshot.bi}\n${r.snapshot.commission}\n${r.snapshot.date}`:'',
        `${item.description} / ${item.unit} / ${item.quantity}\nUnit.: ${money(item.unitPrice)}`,money(item.total),
        i===0?`${r.batchId} / ${r.termId} v${r.version}\n${r.name||'Pendente'} ${r.role||''}\n${r.time?labelDate(r.time):''}\n${r.key||''}\n${r.outcome.note}`:''
      ])),theme:'striped',headStyles:{fillColor:[20,50,74]},styles:{fontSize:7,overflow:'linebreak'},margin:{left:12,right:12}});
    y=(doc as any).lastAutoTable.finalY+8;
    if(y>265){doc.addPage();y=18;}
    doc.setFontSize(9);doc.text('Total documental do grupo: '+money(group.reduce((n,r)=>n+r.snapshot.total,0)),12,y);y+=10;
  }
  if(y>265){doc.addPage();y=18;}
  doc.setFontSize(9);doc.text('Relatório gerencial — confirmação Gov.br por declaração individual da remessa.',12,y);
  return bytes(doc);
}

export type MemberField={memberId:string;name:string;role:string};
export type TermEvidence={name:string;role:string;time:number;key:string;strokes:number[][][];outcome:Outcome;manifestHash:string;drawingHash:string;revoked?:boolean};
export function verificationUrl(key:string){return 'https://emprovex.com.br/assinar-recebimentos#verify='+key;}
// Every designated member has a separate page/field in the ONE consolidated PDF.
// Always rebuild from immutable base, never overwrite another signature field.
export async function consolidateTerm(base:Uint8Array, context:{batchId:string;version:number;termId:string;termHash:string}, members:MemberField[], evidence:Record<string,TermEvidence>){
  const doc=await PDFDocument.load(base),font=await doc.embedFont(StandardFonts.Helvetica),bold=await doc.embedFont(StandardFonts.HelveticaBold);
  const safe=(s:string)=>s.replace(/[^\x20-\x7e\xa0-\xff]/g,'?');
  for(const member of members){
    const page=doc.addPage([595,842]),e=evidence[member.memberId];let y=714;
    page.drawRectangle({x:0,y:756,width:595,height:86,color:rgb(.08,.2,.29)});
    page.drawText('EMPROVEX | Registro de assinatura eletrônica',{x:38,y:796,size:18,font:bold,color:rgb(1,1,1)});
    page.drawText('HOMOLOGAÇÃO - SEM EFEITO OFICIAL',{x:38,y:774,size:11,font,color:rgb(1,1,1)});
    const line=(v:string)=>{for(const part of safe(v).match(/.{1,76}/g)||['']){page.drawText(part,{x:38,y,size:10,font});y-=14;}y-=5;};
    line('Nome: '+member.name);line('Função: '+member.role);line('Remessa: '+context.batchId+' | versão '+context.version);
    line('Termo: '+context.termId);line('SHA-256 do termo base: '+context.termHash);
    if(!e){line('Assinatura eletrônica pendente');page.drawRectangle({x:38,y:120,width:519,height:118,borderColor:rgb(.6,.64,.7),borderWidth:1});continue;}
    line('Data/hora de Brasília: '+labelDate(e.time));line('Método: Google + WebAuthn (Passkey, verificação do usuário)');
    line('Resultado: '+resultLabel(e.outcome.result));if(e.outcome.note)line('Ressalva/motivo: '+e.outcome.note);
    line('Código individual: '+e.key);if(e.revoked)line('REGISTRO REVOGADO — histórico preservado');
    const url=verificationUrl(e.key),linkY=y;
    page.drawText('Verificar registro e confirmação Gov.br (acesso autorizado)',{x:38,y:linkY,size:10,font:bold,color:rgb(.05,.3,.6)});y-=20;
    const annotation=doc.context.obj({Type:PDFName.of('Annot'),Subtype:PDFName.of('Link'),Rect:[38,linkY-3,550,linkY+12],Border:[0,0,0],A:{Type:PDFName.of('Action'),S:PDFName.of('URI'),URI:PDFString.of(url)}});
    page.node.addAnnot(doc.context.register(annotation));
    page.drawRectangle({x:38,y:120,width:519,height:118,borderColor:rgb(.6,.64,.7),borderWidth:1});
    for(const stroke of e.strokes)for(let i=1;i<stroke.length;i++){
      const pos=(p:number[])=>({x:50+p[0]*.49,y:224-p[1]*.092});
      page.drawLine({start:pos(stroke[i-1]),end:pos(stroke[i]),thickness:1.2,color:rgb(.05,.13,.25)});
    }
    page.drawText('Registro Emprovex; não equivale a assinatura Gov.br individual.',{x:38,y:88,size:10,font});
    page.drawText('A situação atual da declaração Gov.br consta no link de verificação.',{x:38,y:70,size:10,font});
  }
  return doc.save();
}
export function generateDeclaration(input:{batchId:string;version:number;id:string;member:MemberField;time:number;manifestHash:string;rows:{termId:string;nf:string;ne:string;supplier:string;termHash:string;key:string;outcome:Outcome}[]}){
 const doc=new jsPDF();header(doc,'Declaração individual de confirmação — Gov.br', 'Remessa '+input.batchId+' | versão '+input.version);
 doc.setFontSize(10);const summary=doc.splitTextToSize(input.member.name+' — '+input.member.role+'\nData/hora do registro (Brasília): '+labelDate(input.time)+'\nDeclaração: '+input.id+'\nManifesto SHA-256: '+input.manifestHash,185);doc.text(summary,12,52);
 autoTable(doc,{startY:Math.max(82,55+summary.length*4.1),head:[['NF / NE / fornecedor','Termo, SHA-256 e código individual','Resultado']],body:input.rows.map(r=>[r.nf+' / '+r.ne+'\n'+r.supplier,r.termId+'\n'+r.termHash+'\n'+r.key,resultLabel(r.outcome.result)+'\n'+r.outcome.note]),theme:'striped',headStyles:{fillColor:[20,50,74]},styles:{fontSize:8,overflow:'linebreak'},margin:{left:12,right:12}});
 let y=(doc as any).lastAutoTable.finalY+12;if(y>235){doc.addPage();y=20;}
 doc.setFontSize(9);doc.text(doc.splitTextToSize('Confirmo os registros eletrônicos individuais listados nesta declaração, respeitando as ressalvas e devoluções. A confirmação não altera os recebimentos fiscais, a liquidação ou o pagamento.',185),12,y);
 doc.line(12,y+27,198,y+27);doc.text(doc.splitTextToSize(input.member.name+' — assinatura Gov.br individual',185),12,y+32);
 return bytes(doc);
}

export const pdfHash = (value:Uint8Array) => createHash('sha256').update(value).digest('hex');
