// Server-generated pilot terms only. The issuer's original PDF is never modified.
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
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
  header(doc,'Termo de conferência — piloto de assinatura eletrônica',`Lote ${batchId} • termo ${termId} • versão ${version}`);
  doc.setFontSize(10); doc.text(doc.splitTextToSize(`NF: ${snapshot.nf} | NE: ${snapshot.ne}\nFornecedor: ${snapshot.supplier}\nEmissão: ${snapshot.date} | BI: ${snapshot.bi}\nComissão: ${snapshot.commission}\nTotal: ${money(snapshot.total)}`,185),12,50);
  grid(doc,snapshot,82);
  return bytes(doc);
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
  if(y>210){doc.addPage();y=18;}
  doc.setFontSize(11);doc.text('Assinatura Gov.br no mesmo PDF (somente homologação)',12,y);y+=12;
  for(const name of [...new Set(rows.filter(r=>r.name).map(r=>r.name+' — '+r.role))]){
    if(y>265){doc.addPage();y=18;}
    doc.line(12,y+10,198,y+10);doc.setFontSize(9);doc.text(doc.splitTextToSize(name,180),12,y+15);y+=26;
  }
  return bytes(doc);
}

export const pdfHash = (value:Uint8Array) => createHash('sha256').update(value).digest('hex');
