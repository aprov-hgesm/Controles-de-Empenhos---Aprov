import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PDFDocument} from 'pdf-lib';
import {buildEventGuide,eventGuideFilename} from '../features/calendario-eventos/buildEventGuide.ts';
import {blankEvent,blankTask,done,pending,readiness,sections} from '../features/calendario-eventos/domain.ts';
const issuedAt='2026-12-14T10:00';
const fixture={...blankEvent('2026-12-16'),id:'fixture',revision:3,title:'Despedida de teste',place:'Garagem',coordinator:'Equipe de teste',audience:'30',notes:'Observacao final MARCADORFINAL',tasks:[
  {...blankTask(sections[0],'a'),description:'Preparar refeicao TESTEPRODUCAO',responsible:'Cozinha',deadline:'2026-12-15T10:00',status:'Concluída'},
  {...blankTask(sections[1],'b'),description:'Retirar material TESTEMATERIAL',responsible:'Deposito',quantity:'10',unit:'kg',origin:'Estoque',deadline:'2026-12-13T10:00'},
  {...blankTask(sections[2],'c'),description:'Salgados TESTEFORNECEDOR',supplier:'Fornecedor de teste',delivery:'2026-12-15T10:00',deadline:'2026-12-14T09:00',status:'Recebido',review:true},
  {...blankTask(sections[3],'d'),description:'Organizar mesas TESTEESPACO'},
]};
const build=e=>buildEventGuide({event:e,issuedAt,readyAt:readiness(e),obligations:pending([e],issuedAt),completedIds:e.tasks.filter(done).map(t=>t.id),sectionNames:sections});
test('Guia A4 preserva dados, revisao, 08h, etapas de pedido e conferência manual',async()=>{
  const doc=build(fixture),raw=doc.output();
  assert.match(raw,/^%PDF-/);
  for(const term of ['GUIA DO EVENTO','08:00','TESTEPRODUCAO','TESTEMATERIAL','TESTEFORNECEDOR','TESTEESPACO','MARCADORFINAL','Recebido','Conferir','ATRASADA','Conferido por','Checklist','Garagem','Equipe de teste'])assert.ok(raw.includes(term),term);
  assert.equal(eventGuideFilename(fixture),'guia-evento-2026-12-16-despedida-de-teste-v3.pdf');
  const parsed=await PDFDocument.load(doc.output('arraybuffer'));
  assert.ok(parsed.getPageCount()>=1);
  for(const page of parsed.getPages()){assert.ok(Math.abs(page.getWidth()-595.28)<1);assert.ok(Math.abs(page.getHeight()-841.89)<1);}
});
test('paginacao completa com 60 providencias e observacao extensa, sem truncar campos',async()=>{
  const tasks=Array.from({length:60},(_,i)=>({...blankTask(sections[i%4],String(i)),description:'ITEM'+String(i).padStart(3,'0')+' '+('texto longo '.repeat(20)),responsible:'RESP'+i+' '+('equipe '.repeat(30)),quantity:'10',origin:'ORIGEM'+i+' '+('material '.repeat(25)),supplier:'fornecedor '.repeat(20),ne:'NE'+i,deadline:'2026-12-15T08:00',delivery:'2026-12-15T10:00'}));
  const e={...fixture,title:'Evento longo '+('planejamento '.repeat(12)),start:'09:30',tasks,notes:'observacao '.repeat(340)+' FIMNOTAS'};
  const doc=build(e),raw=doc.output();
  for(let i=0;i<60;i++)assert.ok(raw.includes('ITEM'+String(i).padStart(3,'0')),String(i));
  assert.ok(raw.includes('FIMNOTAS'));assert.ok(raw.includes('09:30'));assert.ok(raw.includes('NE58'));
  const parsed=await PDFDocument.load(doc.output('arraybuffer'));
  assert.ok(parsed.getPageCount()>5);assert.equal(parsed.getPageCount(),doc.getNumberOfPages());
});
test('guia de evento cancelado não sugere novas ordens e sem tarefa não inventa progresso',()=>{
  const raw=build({...fixture,status:'Cancelado',tasks:[]}).output();
  assert.ok(raw.includes('EVENTO ENCERRADO'));assert.ok(raw.includes('Nenhuma provid'));
  assert.ok(!raw.includes('100%'));
});
