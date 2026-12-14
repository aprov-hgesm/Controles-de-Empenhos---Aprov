import { jsPDF } from 'jspdf';
import type { EventRecord, Pending, Task, Section } from './domain';

export type EventGuideInput = {
  event: EventRecord;
  issuedAt: string;
  readyAt: string;
  obligations: Pending[];
  completedIds: string[];
  sectionNames: readonly Section[];
};

const NAVY='#0b2345', BLUE='#00288e', INK='#172b43', MUTED='#475569', LINE='#cbd5e1', PALE='#f1f5f9', GREEN='#166534', RED='#991b1b', AMBER='#854d0e';
const date=(s:string)=>s?s.slice(0,10).split('-').reverse().join('/'):'Não informado';
const instant=(s:string)=>s?date(s)+' às '+s.slice(11,16):'Não definido';
const clean=(s:string)=>s.normalize('NFC').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g,' ').replace(/[–—]/g,'-').replace(/[‘’]/g,"'").replace(/[“”]/g,'"').replace(/[^\u000a\u0020-\u007e\u00a0-\u00ff]/gu,'?');
export function eventGuideFilename(event:EventRecord):string {
  const slug=event.title.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,70)||'evento';
  return 'guia-evento-'+event.date+'-'+slug+'-v'+event.revision+'.pdf';
}

/** Pure local renderer. No network, DB, images, remote fonts or persistence. */
export function buildEventGuide(input:EventGuideInput):jsPDF {
  const {event:e,issuedAt,readyAt,obligations,completedIds,sectionNames}=input;
  const doc=new jsPDF({orientation:'portrait',unit:'mm',format:'a4',compress:false});
  doc.setProperties({title:clean('Guia do Evento - '+e.title),subject:'Guia operacional do evento',author:'EMPROVEX | Aprovisionamento HGeSM'});
  const left=13,right=197,w=184,bottom=272;
  const completed=new Set(completedIds);
  const isClosed=e.status==='Concluído'||e.status==='Cancelado';
  const late=new Set(obligations.filter(p=>p.bucket==='Atrasadas').map(p=>p.task.id));
  const today=new Set(obligations.filter(p=>p.bucket==='Vencem hoje').map(p=>p.task.id));
  let y=0,context='';
  function font(size:number,bold=false,color=INK){doc.setFont('helvetica',bold?'bold':'normal');doc.setFontSize(size);doc.setTextColor(color);}
  function lines(value:string,width:number,size:number,bold=false):string[]{
    font(size,bold);
    return doc.splitTextToSize(clean(value),width) as string[];
  }
  function header(){
    doc.setFillColor(BLUE);doc.rect(left,10,3,11,'F');
    font(11,true,NAVY);doc.text('EMPROVEX',left+6,14.5);
    font(8,false,MUTED);doc.text('APROVISIONAMENTO | HGeSM',left+6,19.5);
    font(8,true,BLUE);doc.text('GUIA OPERACIONAL DO EVENTO',right,14.5,{align:'right'});
    font(8,false,MUTED);doc.text(date(e.date)+' | Versão '+e.revision,right,19.5,{align:'right'});
    doc.setDrawColor(LINE);doc.line(left,24,right,24);y=29;
  }
  function newPage(){
    doc.addPage();header();
    if(context){font(10,true,BLUE);doc.text(clean(context+' - continuação'),left,y+3.5);y+=9;}
  }
  function room(height:number){if(y+height>bottom)newPage();}
  function write(value:string,size=10,bold=false,color=INK,x=left,width=w){
    const rows=lines(value,width,size,bold),step=size*0.352778*1.35;
    for(const row of rows){room(step+1);font(size,bold,color);doc.text(row,x,y+size*0.352778);y+=step;}
  }
  function section(title:string){
    context='';room(15);context=title;
    doc.setFillColor(PALE);doc.roundedRect(left,y,w,9,1.5,1.5,'F');
    doc.setFillColor(BLUE);doc.rect(left,y,2,9,'F');
    font(11,true,BLUE);doc.text(clean(title),left+5,y+5.9);y+=12;
  }
  function pairs(values:{label:string;value:string}[]){
    const gap=3,cw=(w-gap)/2;
    for(let i=0;i<values.length;i+=2){
      const row=values.slice(i,i+2).map(v=>({...v,wrapped:lines(v.value||'Não informado',cw-6,10,true)}));
      const h=10+Math.max(...row.map(v=>v.wrapped.length))*4.8;
      room(h+3);
      row.forEach((v,j)=>{const x=left+j*(cw+gap);doc.setDrawColor(LINE);doc.roundedRect(x,y,cw,h,1.5,1.5,'S');font(8,true,MUTED);doc.text(clean(v.label),x+3,y+4.2);font(10,true);v.wrapped.forEach((l,k)=>doc.text(l,x+3,y+9+k*4.8));});
      y+=h+3;
    }
  }
  function metrics(){
    const data=[{label:'PROVIDÊNCIAS',value:String(e.tasks.length),color:BLUE},{label:'CONCLUÍDAS',value:String(completed.size),color:GREEN},{label:'EM ABERTO',value:String(e.tasks.length-completed.size),color:INK},{label:'COM ATRASO',value:String(late.size),color:RED}];
    const cw=(w-9)/4;room(22);
    data.forEach((m,i)=>{const x=left+i*(cw+3);doc.setDrawColor(LINE);doc.roundedRect(x,y,cw,19,1.5,1.5,'S');doc.setFillColor(m.color);doc.rect(x,y,cw,1.1,'F');font(17,true,m.color);doc.text(m.value,x+3,y+9.5);font(7.5,true,MUTED);doc.text(m.label,x+3,y+15.5);});y+=23;
    const percent=e.tasks.length?completed.size/e.tasks.length:0;
    room(13);font(9,true);doc.text(e.tasks.length?'Progresso das providências: '+Math.round(percent*100)+'%':'Nenhuma providência registrada',left,y+3.5);doc.setFillColor(PALE);doc.roundedRect(left,y+6,w,3,1,1,'F');if(percent>0){doc.setFillColor(GREEN);doc.rect(left,y+6,w*percent,3,'F');}y+=13;
  }
  function taskCard(t:Task,index:number){
    const actions=obligations.filter(p=>p.task.id===t.id);
    const order=t.section==='Pedidos a fornecedores';
    const state=completed.has(t.id)?'Concluída':isClosed?'Evento encerrado':late.has(t.id)?'ATRASADA':today.has(t.id)?'VENCE HOJE':'Em aberto';
    const color=completed.has(t.id)?GREEN:isClosed?MUTED:late.has(t.id)?RED:today.has(t.id)?AMBER:BLUE;
    const fields=[
      'Situação registrada: '+t.status+' | '+state,
      'Responsável: '+(t.responsible||'Não definido'),
      (order?'Prazo para solicitar: ':'Prazo próprio: ')+(t.deadline?instant(t.deadline):'Não definido'),
      ...(t.quantity||t.unit?['Quantidade: '+[t.quantity,t.unit].filter(Boolean).join(' ')]:[]),
      ...(t.origin?['Origem: '+t.origin]:[]),
      ...(order?['Fornecedor: '+(t.supplier||'Não definido'),'Entrega prevista: '+instant(t.delivery),...(t.ne?['NE informativa: '+t.ne]:[])]:[]),
      ...actions.map(p=>'Ação: '+p.label+' | Limite: '+instant(p.due)+' | '+p.bucket),
      ...(t.review?['ATENÇÃO: prazo precisa de revisão.']:[]),
    ];
    const title=lines(t.description,w-15,11,true);
    const body=fields.flatMap(f=>lines(f,w-12,9.5));
    const h=10+title.length*5.25+body.length*4.55;
    // Keep normal cards together. Extreme text is split at explicit page limits.
    room(Math.min(h+3,bottom-42));
    doc.setDrawColor(color);doc.setLineWidth(.4);doc.rect(left+1,y+1.8,4.3,4.3,'S');doc.setLineWidth(.2);
    if(completed.has(t.id)){doc.line(left+1.6,y+4,left+2.7,y+5.1);doc.line(left+2.7,y+5.1,left+4.7,y+2.4);}
    font(8,true,color);doc.text(String(index).padStart(2,'0'),left+7,y+5);y+=7;
    write(t.description,11,true,INK,left+7,w-8);
    for(const f of fields)write(f,9.5,false,f.startsWith('ATENÇÃO')?AMBER:MUTED,left+7,w-8);
    room(4);doc.setDrawColor(LINE);doc.line(left,y+1,right,y+1);y+=5;
  }
  header();
  write('GUIA DO EVENTO',12,true,BLUE);
  write(e.title,20,true,NAVY);
  write((e.type||'Evento operacional')+' | '+e.status,10,true,MUTED);y+=3;
  pairs([{label:'DATA DO EVENTO',value:date(e.date)},{label:'HORÁRIO',value:e.start?e.start+(e.end?' - '+e.end:''):'Horário a definir'},{label:'PRONTIDÃO OBRIGATÓRIA',value:instant(readyAt)+(e.start?'':' (horário a definir)')},{label:'LOCAL',value:e.place||'Não informado'},{label:'COORDENAÇÃO',value:e.coordinator||'Não informada'},{label:'PÚBLICO ESTIMADO',value:e.audience||'Não informado'}]);
  metrics();
  if(isClosed){write('EVENTO ENCERRADO: '+e.status+'. Esta guia é um registro de consulta, não uma ordem de execução.',10,true,AMBER);y+=3;}
  else if(late.size||today.size){write('ATENÇÃO: '+late.size+' providência(s) com atraso e '+today.size+' com vencimento hoje. Priorize as ações abaixo.',10,true,late.size?RED:AMBER);y+=3;}
  section('01 | Prioridades e próximos prazos');
  if(!obligations.length)write('Nenhuma ação pendente registrada.',10,false,MUTED);
  else{
    write('Até 5 próximas ações, em ordem de prazo. A lista completa está nas seções seguintes.',9,false,MUTED);y+=2;
    const ordered=[...obligations].sort((a,b)=>a.due.localeCompare(b.due));
    for(const p of ordered.slice(0,5)){
      room(18);
      font(9,true,p.bucket==='Atrasadas'?RED:p.bucket==='Vencem hoje'?AMBER:BLUE);
      doc.text(clean(instant(p.due)+' | '+p.bucket),left,y+3.5);y+=5;
      write(p.label+': '+p.task.description,10,true);
      write('Responsável: '+(p.task.responsible||'Não definido'),9,false,MUTED);y+=2;
    }
  }
  y+=3;
  let index=0;
  sectionNames.forEach((name,i)=>{
    section(String(i+2).padStart(2,'0')+' | '+name);
    const tasks=e.tasks.filter(t=>t.section===name).sort((a,b)=>{
      const aDue=obligations.find(p=>p.task.id===a.id)?.due||a.deadline||readyAt;
      const bDue=obligations.find(p=>p.task.id===b.id)?.due||b.deadline||readyAt;
      return Number(completed.has(a.id))-Number(completed.has(b.id))||aDue.localeCompare(bDue);
    });
    if(!tasks.length){write('Nenhuma providência registrada nesta categoria.',9.5,false,MUTED);y+=4;}
    for(const t of tasks)taskCard(t,++index);
  });
  section('06 | Observações e conferência final');
  write(e.notes||'Sem observações registradas.',10);y+=4;
  room(35);
  write('Checklist de conferência presencial (preenchimento manual)',10,true,BLUE);
  for(const label of ['Providências e pendências revisadas','Materiais e pedidos conferidos','Espaço e prontidão verificados']){
    room(7);doc.setDrawColor(MUTED);doc.rect(left+1,y+1,4,4,'S');font(10);doc.text(label,left+8,y+4.5);y+=7;
  }
  room(18);font(9,false,MUTED);doc.text('Conferido por: ___________________________________',left,y+5);doc.text('Data/hora: ___________________',right,y+5,{align:'right'});y+=10;
  write('A marcação no papel não atualiza o EMPROVEX. Registre a execução no calendário.',8.5,false,MUTED);
  const pages=doc.getNumberOfPages();
  for(let i=1;i<=pages;i++){
    doc.setPage(i);doc.setDrawColor(LINE);doc.line(left,278,right,278);
    font(8,false,MUTED);doc.text('Emitido em '+instant(issuedAt)+' (Brasília) | Versão '+e.revision,left,283);
    doc.text(i+' / '+pages,right,283,{align:'right'});
    doc.text('Guia de apoio operacional - consulte o sistema para alterações posteriores.',left,288);
  }
  return doc;
}
