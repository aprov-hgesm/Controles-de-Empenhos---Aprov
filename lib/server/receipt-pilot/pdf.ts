// Server-generated pilot terms only. The issuer's original PDF is never modified.
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { PDFDocument, StandardFonts, rgb, PDFName, PDFString, PDFArray, PDFRawStream, decodePDFRawStream, degrees } from 'pdf-lib';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import { createHash } from 'node:crypto';

export type VistoResponsavel = 'FISCAL_ADMINISTRATIVO'|'ORDENADOR_DESPESAS';
export type Snapshot = {
  nf:string; ne:string; supplier:string; date:string; total:number; commission:string; bi:string;
  items:{code?:string; description:string; unit:string; quantity:number; unitPrice:number; total:number}[];
  sourceFingerprint?:string; neDate?:string; neTotal?:number; invoiceSupplier?:string; receiptNumber?:number|string; receiptYear?:number; vistoResponsavel?:VistoResponsavel; termPageCount?:number;
};
export type Outcome = {termId:string; result:string; note:string};
export const resultLabel = (result:string,official=false) => ({confirmed:official?'Confirmado':'Confirmado (homologação)',reservation:'Com ressalva',returned:'Devolvido',pending:'Pendente'}[result] || 'Pendente');
const money = (value:number) => value.toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const labelDate = (time:number) => new Date(time).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'});
const bytes = (doc:jsPDF) => new Uint8Array(doc.output('arraybuffer'));

function header(doc:jsPDF, title:string, subtitle:string,official=false) {
  doc.setFillColor(20,50,74); doc.rect(0,0,210,32,'F'); doc.setTextColor(255,255,255);
  doc.setFontSize(13); doc.setFont('helvetica','bold'); doc.text('EMPROVEX  |  HGeSM  •  UG 160416',12,10);
  doc.setFontSize(10); doc.text(doc.splitTextToSize(title,185),12,18);
  doc.setFontSize(8); doc.text(official?'RELATÓRIO DE RECEBIMENTO':'HOMOLOGAÇÃO — SEM EFEITO OFICIAL',12,28);
  doc.setTextColor(35,45,55); doc.setFont('helvetica','normal'); doc.setFontSize(9);
  doc.text(doc.splitTextToSize(subtitle,185),12,39);
}
// The operational TR's institutional typography, 20 mm margin, blue section lines,
// six numbered sections, fiscal item grid and two-column signature area are kept.
// The document is a deliberately non-official copy: no number is reserved, no ateste
// or inspection answer is inferred. Its final section is rendered with the actual
// pilot signers in consolidateTerm, from the immutable base and verified evidence.
const PRIMARY:[number,number,number]=[11,28,48], BLUE:[number,number,number]=[0,40,142], TEXT:[number,number,number]=[50,50,50];
const brDate=(v?:string)=>v?.match(/^\d{4}-\d{2}-\d{2}/)?.[0].split('-').reverse().join('/')||v||'Não informada';
const institutionalLines=['MINISTÉRIO DA DEFESA','EXÉRCITO BRASILEIRO','HOSPITAL GERAL DE SANTA MARIA'];
function institutionalHeader(doc:jsPDF, title:string,official=false){
 let y=15;
 for(const [i,line] of institutionalLines.entries()){
  doc.setFont('helvetica','bold');doc.setFontSize(i===institutionalLines.length-1?10:9);doc.setTextColor(...PRIMARY);
  doc.text(line,105,y,{align:'center'});y+=6;
 }
 doc.setTextColor(...BLUE);doc.setFontSize(11);doc.text(doc.splitTextToSize(title,170),105,y+4,{align:'center'});
 if(!official){doc.setTextColor(153,37,37);doc.setFontSize(9);doc.text('HOMOLOGAÇÃO — SEM EFEITO OFICIAL',105,y+12,{align:'center'});}
 return y+20;
}
function standardPages(doc:jsPDF,footer:string,showPageCount=true){
 const n=doc.getNumberOfPages();
 for(let i=1;i<=n;i++){
  doc.setPage(i);doc.setDrawColor(220,220,220);doc.setLineWidth(.15);doc.line(20,282,190,282);
  doc.setFont('helvetica','normal');doc.setFontSize(8);doc.setTextColor(120,120,120);
  doc.text(footer,20,287);if(showPageCount)doc.text('Página '+i+' de '+n,190,287,{align:'right'});
 }
}
export function generateTerm(snapshot:Snapshot,batchId:string,termId:string,version:number,official=false,onPageCount?:(pages:number)=>void) {
 const doc=new jsPDF({orientation:'portrait',unit:'mm',format:'a4'});
 const suffix=snapshot.receiptNumber&&snapshot.receiptYear?'Nº '+snapshot.receiptNumber+'/'+snapshot.receiptYear+(official?'':' (referência)'):official?'— NF '+snapshot.nf:'— CÓPIA DE TESTE';
 let y=institutionalHeader(doc,'TERMO DE RECEBIMENTO DE ARTIGOS DE QR '+suffix,official);
 const ensure=(height:number)=>{if(y+height>275){doc.addPage();y=20;}};
 const paragraph=(value:string,size=9,style:'normal'|'bold'='normal',indent=0)=>{
  doc.setFont('helvetica',style);doc.setFontSize(size);doc.setTextColor(...TEXT);
  for(const line of doc.splitTextToSize(value,170-indent)){
   ensure(size*.4+1.3);doc.text(line,20+indent,y);y+=size*.4+1.3;
  }
 };
 const section=(title:string)=>{
  ensure(18);y+=3;doc.setFont('helvetica','bold');doc.setFontSize(10);doc.setTextColor(...BLUE);
  doc.text(title,20,y);y+=1.5;doc.setDrawColor(...BLUE);doc.setLineWidth(.3);doc.line(20,y,190,y);y+=4.5;
 };
 section('1. NOMEAÇÃO DA COMISSÃO');
 paragraph(official?'A Comissão de Recebimento de material do Hospital Geral de Santa Maria, nomeada por intermédio do Boletim Interno indicado abaixo, procede ao exame dos artigos constantes nos documentos relacionados.':'Cópia de conferência para homologação do fluxo eletrônico do HGeSM. A composição abaixo identifica exclusivamente campos de teste. Não comprova designação, recebimento ou ateste de material.');
 paragraph('Composição: '+snapshot.commission+' | BI: '+snapshot.bi,8);
 section('2. IDENTIFICAÇÃO DO MATERIAL');
 autoTable(doc,{startY:y,margin:{left:20,right:20,top:20,bottom:22},
  head:[['Código','Descrição do Material','Und','Qtd','Val. Unit.','Total']],
  body:snapshot.items.map(item=>[item.code||'—',item.description,item.unit,String(item.quantity),money(item.unitPrice),money(item.total)]),
  theme:'striped',headStyles:{fillColor:BLUE,textColor:255,fontSize:8,fontStyle:'bold',halign:'left'},
  bodyStyles:{fontSize:8,textColor:50},columnStyles:{0:{cellWidth:20},1:{cellWidth:'auto'},2:{cellWidth:12,halign:'center'},3:{cellWidth:12,halign:'center'},4:{cellWidth:25,halign:'right'},5:{cellWidth:25,halign:'right'}}});
 y=(doc as any).lastAutoTable.finalY+6;
 section('3. DADOS DA NOTA DE EMPENHO');
 paragraph('Nota de Empenho nº: '+snapshot.ne+'   |   Data de Emissão: '+brDate(snapshot.neDate)+'   |   Valor Total: '+(typeof snapshot.neTotal==='number'?money(snapshot.neTotal):'Não informado'));
 paragraph('Fornecedor Credor: '+snapshot.supplier);
 section('4. DADOS DA NOTA FISCAL');
 paragraph('Nota Fiscal nº: '+snapshot.nf+'   |   Data de Emissão: '+brDate(snapshot.date)+'   |   Valor Total: '+money(snapshot.total));
 paragraph('Empresa Emitente: '+(snapshot.invoiceSupplier||snapshot.supplier));
 section('5. ASPECTOS A SEREM VERIFICADOS');
 paragraph(official?'A conferência dos aspectos abaixo integra o parecer individual de cada membro, registrado eletronicamente.':'Campos não preenchidos na homologação; não há declaração de inspeção física.',8);
 const questions=[
 'A quantidade fornecida está de acordo com o previsto na Nota de Empenho e na NF?',
 'A marca do produto está de acordo com o descrito na Nota de Empenho?',
 'Os produtos estão dentro do prazo de validade?',
 'Os produtos atendem todas as especificações constantes da Nota de Empenho e do edital?',
 'Os produtos apresentam algum defeito/problema aparente?'];
 for(const [i,q] of questions.entries()){
  doc.setFontSize(9);ensure(Math.max(17,doc.splitTextToSize(q,165).length*5+8));
  paragraph(String.fromCharCode(97+i)+'. '+q);
  doc.setFont('helvetica','bold');doc.setFontSize(8);doc.setTextColor(...BLUE);doc.text(official?'Conferência individual registrada no parecer eletrônico.':'[   ] SIM       [   ] NÃO       [   ] NÃO É O CASO',30,y);y+=6;
 }
 paragraph(official?'A seção 6 (assinaturas e parecer final) integra a via consolidada.':'A seção 6 (assinaturas e parecer de teste) integra a via consolidada.',8);
 standardPages(doc,official?'Termo de Recebimento de Artigos de QR '+suffix:'Termo de Recebimento de Artigos de QR — homologação',!official);
 onPageCount?.(doc.getNumberOfPages());
 return bytes(doc);
}
/** Build a real-document test copy: source bytes untouched and every copy marked. */
export async function buildTestConsolidatedBase(term:Uint8Array,sources:Uint8Array[],official=false){
  const doc=await PDFDocument.create(),font=await doc.embedFont(StandardFonts.HelveticaBold);
  for(const source of [...sources,term]){
    const loaded=await PDFDocument.load(source);
    for(const page of await doc.copyPages(loaded,loaded.getPageIndices())){
      doc.addPage(page);
      const {width,height}=page.getSize();
      const size=Math.min(19,width/34);
      if(!official)page.drawText('HOMOLOGACAO - SEM EFEITO OFICIAL',{x:8,y:Math.max(12,height*.48),size,font,color:rgb(.75,.12,.12),opacity:.55,rotate:degrees(24)});
    }
  }
  return doc.save();
}
export async function signedTerm(original:Uint8Array, evidence:{name:string;role:string;time:number;key:string;strokes:number[][][];outcome:Outcome;manifestHash:string;drawingHash:string;method?:string}) {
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
  page.drawText(evidence.method==='google-declaration'?'Assinatura eletrônica registrada por conta Google verificada.':'Registro histórico de assinatura eletrônica (Google + Passkey).',{x:38,y:100,size:10,font});
  page.drawText('Não é assinatura individual Gov.br, ICP-Brasil ou PAdES.',{x:38,y:82,size:10,font});
  return doc.save();
}

export type ReportRow = { batchId:string; version:number; termId:string; snapshot:Snapshot; outcome:Outcome; time?:number; key?:string; name?:string; role?:string };
export function generateReport(period:{from:string;to:string;kind:'weekly'|'fortnightly'|'monthly'}, rows:ReportRow[], reportId:string,official=false) {
  const title={weekly:'Relatório Semanal',fortnightly:'Relatório Quinzenal',monthly:'Relatório Mensal'}[period.kind]+' da Comissão de Recebimento de Gêneros';
  const doc=new jsPDF(); header(doc,title,`Período: ${period.from} a ${period.to} | Registro: ${reportId}`,official);
  const groups=['confirmed','reservation','returned','pending'];
  let y=52;
  for(const result of groups){
    const group=rows.filter(r=>r.outcome.result===result);
    if(!group.length)continue;
    if(y>245){doc.addPage();y=18;}
    doc.setFont('helvetica','bold');doc.setFontSize(12);doc.text(resultLabel(result,official),12,y); y+=5;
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
export type TermEvidence={name:string;role:string;time:number;key:string;strokes:number[][][];outcome:Outcome;manifestHash:string;drawingHash:string;method?:string;revoked?:boolean};
export function verificationUrl(key:string){return 'https://emprovex.com.br/assinar-recebimentos?ui=20261223v09#verify='+key;}
// Shared signature section inspired by the supplied SPED DIEx and EB10-IG-01.001
// art. 57 (centered name/function, no horizontal signature line). The drawn
// concordance is only pilot evidence; never an EB-issued digital signature.
// The sealed base is never mutated in Drive: each rendering is a derivative.
const INK=rgb(.08,.08,.08),ACCENT=rgb(0,.157,.557),MUTED=rgb(.30,.34,.40),RULE=rgb(.12,.12,.12),RED=rgb(.61,.15,.15);
const safeText=(s:string)=>s.replace(/[\u2013\u2014]/g,'-').replace(/[\u2018\u2019]/g,"'").replace(/[\u201c\u201d]/g,'"').replace(/[^\n\x20-\x7e\xa0-\xff]/g,'?');
// Only recognize the known server-generated TR's final marker and footer, not arbitrary issuer pages.
function signatureContinuationY(doc:PDFDocument,official=false):number|null{
 const page=doc.getPage(doc.getPageCount()-1),{width,height}=page.getSize();
 if(Math.abs(width-595.28)>1||Math.abs(height-841.89)>1||page.getRotation().angle!==0)return null;
 try{
  const contents=page.node.Contents(),refs=contents instanceof PDFArray?contents.asArray():[contents];
  for(const ref of refs){
   const stream=doc.context.lookup(ref);
   if(!(stream instanceof PDFRawStream))continue;
   const raw=Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1');
   const marker=raw.match(/([\d.]+)\s+([\d.]+)\s+Td\s*\(A seção 6 \\\(assinaturas e parecer (?:de teste|final)\\\) integra a via consolidada\.\) Tj\s*ET/);
   if(!marker)continue;
   // The marker is the last content before the standard footer. Allow only the
   // exact jsPDF footer layout (and the known later test watermark). Fail closed.
   const tail=raw.slice(marker.index!+marker[0].length);
   const knownFooter=/^\s*[\d.]+ G\s*[\d.]+ w\s*[\d.]+ [\d.]+ m\s*[\d.]+ [\d.]+ l\s*S\s*BT[\s\S]*?\(Termo de Recebimento de Artigos de QR[^)]*\) Tj\s*ET/;
   if(!knownFooter.test(tail)||(!official&&!/\(Página \d+ de \d+\) Tj\s*ET/.test(tail)))continue;
   const y=Number(marker[2]);if(Math.abs(Number(marker[1])-56.69)>1||!Number.isFinite(y)||y<385||y>height-20)continue;
   return y-27;
  }
 }catch{/* Unknown content encoding: use a clean continuation page instead. */}
 return null;
}
export async function consolidateTerm(base:Uint8Array, context:{batchId:string;version:number;termId:string;termHash:string;vistoResponsavel?:VistoResponsavel;official?:boolean;officialComplete?:boolean;termBasePages?:number}, members:MemberField[], evidence:Record<string,TermEvidence>){
 const doc=await PDFDocument.load(base),font=await doc.embedFont(StandardFonts.Helvetica),bold=await doc.embedFont(StandardFonts.HelveticaBold);
 const seal=await doc.embedPng(readFileSync(join(process.cwd(),'public/receipt/emprovex-signature-seal.png')));
 const margin=56.7,width=595.28,height=841.89,right=width-margin,span=right-margin,center=width/2,bottom=57;
 const official=context.official===true;
 const basePages=doc.getPageCount();
 const termBasePages=official&&Number.isInteger(context.termBasePages)&&context.termBasePages!>=1&&context.termBasePages!<=basePages?context.termBasePages!:1;
 const continuation=signatureContinuationY(doc,official);
 let page=continuation===null?doc.addPage([width,height]):doc.getPage(doc.getPageCount()-1),y=0,existing=continuation!==null;
 function wrapText(input:string,max:number,size:number,weight=font){
  const result:string[]=[];
  for(const block of safeText(input).split(/\n/)){
   let line='';
   for(const word of block.split(/\s+/)){
    const candidate=line?line+' '+word:word;
    if(weight.widthOfTextAtSize(candidate,size)<=max){line=candidate;continue;}
    if(line)result.push(line);line='';
    for(const ch of word){if(line&&weight.widthOfTextAtSize(line+ch,size)>max){result.push(line);line='';}line+=ch;}
   }
   result.push(line);
  }return result;
 }
 const centerText=(value:string,top:number,size:number,weight=font,color=INK,max=span)=>{
  for(const line of wrapText(value,max,size,weight)){page.drawText(line,{x:center-weight.widthOfTextAtSize(line,size)/2,y:top,size,font:weight,color});top-=size+3;}return top;
 };
 const footer=()=>{
  if(existing)return; // Never overwrite the original generated term's footer.
  page.drawLine({start:{x:margin,y:40},end:{x:right,y:40},thickness:.4,color:rgb(.65,.65,.65)});
  page.drawText(official?'Termo de Recebimento de Artigos de QR':'Termo de Recebimento de Artigos de QR - homologação',{x:margin,y:28,size:8,font,color:MUTED});
  const label='Pág. '+doc.getPageCount();
  if(!official)page.drawText(label,{x:right-font.widthOfTextAtSize(label,8),y:28,size:8,font,color:MUTED});
 };
 const title=(label:string,at=height-34)=>{
  y=at;
  if(!official)y=centerText('HOMOLOGAÇÃO - SEM EFEITO OFICIAL',y,9,bold,RED)-8;
  if(label.startsWith('6. ASSINATURAS E PARECER FINAL')){
   // Exact TR section style: Helvetica Bold 10pt, original BLUE, 20mm margins,
   // and the same 0.3mm separator 1.5mm below the heading baseline.
   const sectionBlue=rgb(BLUE[0]/255,BLUE[1]/255,BLUE[2]/255);
   page.drawText(label,{x:margin,y,size:10,font:bold,color:sectionBlue});
   const lineY=y-1.5*72/25.4;
   page.drawLine({start:{x:margin,y:lineY},end:{x:right,y:lineY},thickness:.3*72/25.4,color:sectionBlue});
   y-=26; // Preserve the spacing and pagination approved for v3.
  }else y=centerText(label,y,11,bold)-12;
 };
 const drawWrapped=(v:string,x:number,top:number,max:number,size:number,weight=font,color=INK)=>{
  for(const line of wrapText(v,max,size,weight)){page.drawText(line,{x,y:top,size,font:weight,color});top-=size+3;}return top;
 };
 const newPage=(label:string)=>{footer();page=doc.addPage([width,height]);existing=false;title(label);};
 const rule=(top:number)=>page.drawLine({start:{x:margin,y:top},end:{x:right,y:top},thickness:.55,color:RULE});
 const link=(label:string,key:string,x:number,top:number,size:number)=>{
  page.drawText(label,{x,y:top,size,font:bold,color:ACCENT});
  const w=bold.widthOfTextAtSize(label,size);
  page.drawLine({start:{x,y:top-1},end:{x:x+w,y:top-1},thickness:.5,color:ACCENT});
  const annotation=doc.context.obj({Type:PDFName.of('Annot'),Subtype:PDFName.of('Link'),Rect:[x,top-3,x+w,top+size+2],Border:[0,0,0],A:{Type:PDFName.of('Action'),S:PDFName.of('URI'),URI:PDFString.of(verificationUrl(key))}});
  page.node.addAnnot(doc.context.register(annotation));
 };
 const heading='6. ASSINATURAS E PARECER FINAL',evidenceHeading='REGISTROS DAS ASSINATURAS ELETRÔNICAS';
 title(heading,continuation??undefined);
 const confirmed=official&&context.officialComplete===true&&members.length>0&&members.every(m=>evidence[m.memberId]?.outcome.result==='confirmed'&&!evidence[m.memberId]?.revoked);
 y=drawWrapped(official?(confirmed?'Diante dos exames realizados, a Comissão de Recebimento DECLARA que os artigos constantes na presente Nota Fiscal foram recebidos de acordo com as especificações exigidas.':'Parecer em acompanhamento: a conclusão do recebimento depende das assinaturas individuais, das respectivas declarações Gov.br e da resolução de eventuais ressalvas ou devoluções.'):'Assinaturas eletrônicas de homologação, sem efeito de recebimento oficial. Os desenhos não equivalem a assinatura Gov.br.',margin,y,span,official?8.5:9)-12;
 for(const m of members){
  const e=evidence[m.memberId],name=m.name.toUpperCase(),role=m.role+(e?.revoked?' - REGISTRO REVOGADO':'');
  // Approximately twice the former 54pt row interval; dedicated drawing space.
  const needed=56+wrapText(name,span,10,bold).length*13+wrapText(role,span,9).length*12+26;
  if(y-needed<bottom)newPage(heading+' (continuação)');
  if(e?.method==='gov-direct'){
   centerText('Declaração Gov.br vinculada',y-13,10,bold,e.revoked?RED:ACCENT);
   centerText(labelDate(e.time)+' (Brasília)',y-27,8,font,MUTED);
  }else if(e){
   for(const stroke of e.strokes)for(let k=1;k<stroke.length;k++){
    const pos=(p:number[])=>({x:center-76+p[0]*152/1000,y:y-4-p[1]*38/1000});
    page.drawLine({start:pos(stroke[k-1]),end:pos(stroke[k]),thickness:1.15,color:e.revoked?MUTED:INK});
   }
  }else centerText('Aguardando assinatura',y-23,9,font,MUTED);
  y-=56;y=centerText(name,y,10,bold);y=centerText(role,y,9,font,e?.revoked?RED:INK)-26;
 }
 // A true blank area (70pt tall above name) for the external Gov.br stamp.
 if(y-96<bottom)newPage(heading+' (continuação)');
 y-=70;
 y=centerText(context.vistoResponsavel==='ORDENADOR_DESPESAS'?'Visto do ORDENADOR DE DESPESAS':'Visto do FISCAL ADMINISTRATIVO',y,10,bold);
 y=centerText('Campo reservado à assinatura Gov.br',y,9,font,MUTED)-18;
 const signed=members.filter(m=>evidence[m.memberId]);
 const sealWidth=104,sealHeight=seal.height*sealWidth/seal.width,bodyX=margin+sealWidth+14,inner=right-bodyX;
 const records=signed.map(m=>{
  const e=evidence[m.memberId];
  const method=e.method==='gov-direct'?'Recebimento atestado via declaração Gov.br':e.method==='google-declaration'?'Assinatura eletrônica · Google verificado':'Google + Passkey (registro histórico)';
  const date=labelDate(e.time);
  const parts=[{text:m.name.toUpperCase()+' | '+m.role,weight:bold,size:9.5,color:INK},
   {text:method+' · '+date+' (Brasília)',weight:font,size:9,color:INK},
   {text:resultLabel(e.outcome.result,official)+(e.revoked?' | REGISTRO REVOGADO':'')+(e.outcome.note?' | Ressalva: '+e.outcome.note:''),weight:font,size:9,color:e.revoked?RED:MUTED}];
  const height=Math.max(sealHeight+16,parts.reduce((n,part)=>n+wrapText(part.text,inner,part.size,part.weight).length*(part.size+3),0)+30);
  return {e,parts,height};
 });
 // Keep all evidence together when it fits on a fresh page; never leave an
 // isolated heading or force a footer-only page for ordinary remessas.
 const groupHeight=records.reduce((n,r)=>n+r.height+7,0)+32;
 if(y-groupHeight<bottom&&groupHeight<height-100)newPage(evidenceHeading);
 else if(y-85<bottom)newPage(evidenceHeading);
 else y=centerText(evidenceHeading,y,11,bold)-14;
 if(!signed.length)y=drawWrapped('Nenhuma assinatura eletrônica registrada nesta via.',margin,y,span,9,font,MUTED)-10;
 for(const r of records){
  if(y-r.height<bottom)newPage(evidenceHeading+' (continuação)');
  rule(y+4);
  page.drawImage(seal,{x:margin,y:y-(r.height+sealHeight)/2+4,width:sealWidth,height:sealHeight,opacity:r.e.revoked?.45:1});
  let by=y-8;
  for(const part of r.parts)by=drawWrapped(part.text,bodyX,by,inner,part.size,part.weight,part.color);
  link(r.e.method==='gov-direct'?'Verificar declaração Gov.br':'Verificar assinatura e declaração Gov.br',r.e.key,bodyX,by-1,9);
  // Retain complete code for paper/manual verification without displaying hash noise.
  drawWrapped('Código: '+r.e.key,bodyX,by-14,inner,7.5,font,MUTED);
  rule(y-r.height+2);y-=r.height+7;
 }
 const manifest=Object.values(evidence)[0]?.manifestHash;
 // Audit identities remain in the immutable evidence and full PDF metadata.
 // Keep the printed page intelligible; the clickable code resolves to verifier details.
 doc.setKeywords(['EMPROVEX',official?'RECEBIMENTO INSTITUCIONAL':'HOMOLOGAÇÃO - SEM EFEITO OFICIAL','Remessa '+context.batchId,'Versão '+context.version,'Termo '+context.termId,'SHA-256 do termo base '+context.termHash,...(manifest?['SHA-256 do manifesto '+manifest]:[]),...Object.values(evidence).flatMap(e=>['Código '+e.key,...(e.method==='gov-direct'?[]:['SHA-256 do desenho '+e.drawingHash])])]);
 footer();
 if(official){const first=basePages-termBasePages,total=doc.getPageCount()-first;for(let index=first;index<doc.getPageCount();index++){const p=doc.getPage(index),label='Página '+(index-first+1)+' de '+total;p.drawText(label,{x:right-font.widthOfTextAtSize(label,8),y:28,size:8,font,color:MUTED});}}
 return doc.save();
}

export function generateDeclaration(input:{batchId:string;version:number;id:string;member:MemberField;time:number;manifestHash:string;official?:boolean;direct?:boolean;rows:{termId:string;nf:string;ne:string;supplier:string;termHash:string;key:string;outcome:Outcome;items?:Snapshot['items'];total?:number;bi?:string}[]}){
 const doc=new jsPDF({orientation:'portrait',unit:'mm',format:'a4'});
 // Stable PDF identity for retries of the SAME immutable signed declaration.
 // Do not re-render an already archived or issued document. The actual issuance
 // timestamp is stored independently; this metadata uses the signature time.
 doc.setFileId(createHash('sha256').update(input.id+':'+input.manifestHash).digest('hex').slice(0,32).toUpperCase());
 const stamp=new Date(input.time).toISOString().replace(/[-:T]/g,'').slice(0,14);
 doc.setCreationDate('D:'+stamp+"+00'00'");
 let y=institutionalHeader(doc,input.direct?'DECLARAÇÃO INDIVIDUAL DE RECEBIMENTO — GOV.BR':'DECLARAÇÃO INDIVIDUAL DE CONFIRMAÇÃO — GOV.BR',input.official===true);
 doc.setFont('helvetica','bold');doc.setFontSize(11);doc.setTextColor(...PRIMARY);
 doc.text('Identificação do registro eletrônico',20,y);y+=3;
 doc.setDrawColor(...BLUE);doc.setLineWidth(.3);doc.line(20,y,190,y);y+=6;
 doc.setFontSize(10);const memberLines=doc.splitTextToSize(input.member.name+' — '+input.member.role,170);doc.text(memberLines,20,y);y+=memberLines.length*4.5+5.5;
 doc.setFont('helvetica','normal');doc.setFontSize(8.7);doc.setTextColor(...TEXT);
 for(const value of [(input.direct?'Remessa preparada em (Brasília): ':'Data/hora do registro (Brasília): ')+labelDate(input.time),'Remessa: '+input.batchId+' | versão '+input.version,'Declaração: '+input.id,'Manifesto SHA-256: '+input.manifestHash]){
  const lines=doc.splitTextToSize(value,170);doc.text(lines,20,y);y+=lines.length*4.6;
 }
 y+=4;doc.setFont('helvetica','bold');doc.setFontSize(10);doc.setTextColor(...BLUE);doc.text('Documentos abrangidos ('+input.rows.length+')',20,y);y+=3;
 autoTable(doc,{startY:y,margin:{left:20,right:20,top:20,bottom:24},head:[['NF / NE / fornecedor','Identificação e verificação','Resultado']],
 body:input.rows.map(r=>[r.nf+' / '+r.ne+'\n'+r.supplier,'Termo: '+r.termId+'\nSHA-256: '+r.termHash+'\nCódigo: '+r.key,resultLabel(r.outcome.result,input.official===true)+(r.outcome.note?'\n'+r.outcome.note:'')]),
 theme:'striped',headStyles:{fillColor:BLUE,textColor:255,fontSize:8,fontStyle:'bold'},
 styles:{fontSize:7.8,cellPadding:2.5,overflow:'linebreak',valign:'top',textColor:TEXT},
 columnStyles:{0:{cellWidth:44},1:{cellWidth:88},2:{cellWidth:38}},rowPageBreak:'avoid'});
 y=(doc as any).lastAutoTable.finalY+12;
 if(input.direct){
  if(y>235){doc.addPage();y=20;}
  doc.setFont('helvetica','bold');doc.setFontSize(10);doc.setTextColor(...BLUE);doc.text('Relação de artigos e valores',20,y);y+=3;
  autoTable(doc,{startY:y,margin:{left:20,right:20,top:20,bottom:24},head:[['NF / NE / BI','Artigo / unidade / quantidade','Valor']],
   body:input.rows.flatMap(r=>(r.items||[]).map((item,i)=>[i===0?r.nf+' / '+r.ne+'\n'+(r.bi||''):'',item.description+' / '+item.unit+' / '+item.quantity+'\nUnit.: '+money(item.unitPrice),money(item.total)])),theme:'striped',headStyles:{fillColor:BLUE,textColor:255,fontSize:8},styles:{fontSize:8,cellPadding:2,overflow:'linebreak'},rowPageBreak:'avoid',columnStyles:{0:{cellWidth:48},1:{cellWidth:92},2:{cellWidth:30}}});
  y=(doc as any).lastAutoTable.finalY+10;
 }
 if(y>218){doc.addPage();y=20;}
 doc.setFontSize(9);doc.setFont('helvetica','normal');doc.setTextColor(...TEXT);
 const statement=doc.splitTextToSize(input.direct?'Declaro, na condição de membro da Comissão de Recebimento designada, que examinei os artigos e os termos de recebimento identificados acima e atesto individualmente o recebimento em conformidade de todos os documentos listados. Minha assinatura eletrônica avançada nesta declaração abrange exclusivamente os termos e a versão da remessa identificados. Caso haja divergência, não assine esta declaração e comunique o Aprovisionamento.':input.official===true?'Declaro que examinei os documentos acima relacionados e confirmo, individualmente, as assinaturas eletrônicas registradas no Emprovex, com os respectivos resultados, ressalvas ou devoluções. A assinatura Gov.br desta declaração vincula-se exclusivamente à remessa e aos registros identificados.':'Confirmo os registros eletrônicos individuais listados nesta declaração, respeitando as ressalvas e devoluções. Este documento destina-se exclusivamente à homologação e não altera recebimentos fiscais, liquidação ou pagamento.',170);
 doc.text(statement,20,y);y+=statement.length*4.5+6;
 // White, free signing area is deliberately left for the external Gov.br signature.
 doc.setDrawColor(180,180,180);doc.setLineWidth(.2);doc.line(48,y+19,162,y+19);
 doc.setFont('helvetica','bold');doc.setTextColor(...PRIMARY);doc.text(doc.splitTextToSize(input.member.name.toUpperCase(),154),105,y+25,{align:'center'});
 doc.setFont('helvetica','normal');doc.setFontSize(8);doc.text('Campo reservado à assinatura Gov.br individual',105,y+30,{align:'center'});
 standardPages(doc,input.direct?'Declaração individual de recebimento':input.official===true?'Declaração individual de confirmação':'Declaração individual de confirmação — homologação');
 return bytes(doc);
}

export const pdfHash = (value:Uint8Array) => createHash('sha256').update(value).digest('hex');
