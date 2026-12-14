import {test} from 'node:test';
import assert from 'node:assert/strict';
import {blankEvent,blankTask,sections,readiness,localClock,validate,pending,reschedule,duplicate,conflict,done,weekStart} from '../features/calendario-eventos/domain.ts';

const task=(section,description,id='t')=>({...blankTask(section,id),description});
const event=(id,date,title,extra={})=>({...blankEvent(date),id,revision:1,title,...extra});
const a=event('a','2026-12-16','Evento A',{start:'08:30',tasks:[task(sections[0],'Produzir bolo')]});
const b=event('b','2026-12-16','Despedida',{tasks:[task(sections[1],'Retirar carne')]});
const c=event('c','2026-12-17','Aniversariantes',{place:'Garagem',tasks:[task(sections[0],'Risoto')]});
const d=event('d','2026-12-18','Evento B',{tasks:[task(sections[1],'Bolo — origem a definir')]});
const e=event('e','2026-12-22','Natal',{place:'Garagem',tasks:[task(sections[0],'Churrasco')]});
test('mínimo título e data; datas civis e semana de Brasília',()=>{
  assert.equal(validate(event('x','2026-12-16','Data comemorativa')),'');
  assert.equal(localClock(new Date('2026-12-16T02:59:00Z')),'2026-12-15T23:59');
  assert.equal(weekStart('2026-12-13'),'2026-12-07');
  assert.notEqual(validate(event('x','2026-02-30','Data inválida')),'');
});
test('cinco eventos isolados, dois no dia 16; apenas sem hora usa 08h',()=>{
  assert.equal([a,b,c,d,e].filter(x=>x.date==='2026-12-16').length,2);
  assert.equal(readiness(a),'2026-12-16T08:30');
  assert.equal(readiness(b),'2026-12-16T08:00');
  assert.equal(conflict(a,b),false);
  assert.equal(pending([a,b],'2026-12-16T08:01').find(p=>p.event.id==='b').bucket,'Atrasadas');
  assert.equal(pending([a,b],'2026-12-16T08:01').find(p=>p.event.id==='a').bucket,'Vencem hoje');
});
test('prazo próprio anterior não é sobrescrito; novo prazo tardio é recusado',()=>{
  const t={...b.tasks[0],deadline:'2026-12-15T14:00'};
  assert.equal(pending([{...b,tasks:[t]}],'2026-12-15T13:00')[0].due,t.deadline);
  assert.notEqual(validate({...b,tasks:[{...t,deadline:'2026-12-16T08:01'}]}),'');
});
test('solicitação anterior à entrega, recebimento e conferência separados',()=>{
  const t={...task(sections[2],'Salgados'),deadline:'2026-12-14T10:00',delivery:'2026-12-15T15:00',responsible:'Operador'};
  const x={...b,tasks:[t]};
  assert.equal(validate(x),'');
  assert.equal(pending([x],'2026-12-14T09:00')[0].label,'Solicitar');
  assert.equal(pending([x],'2026-12-14T09:00')[0].bucket,'Vencem hoje');
  assert.equal(done({...t,status:'Confirmado'}),false);
  assert.equal(done({...t,status:'Recebido'}),false);
  assert.equal(pending([{...x,tasks:[{...t,status:'Recebido'}]}],'2026-12-15T16:00')[0].label,'Conferir');
  assert.equal(done({...t,status:'Conferido'}),true);
  assert.notEqual(validate({...x,tasks:[{...t,delivery:'2026-12-16T08:00'}]}),'');
});
test('remarcação preserva compromisso, sinaliza revisão e bloqueia novos atrasos',()=>{
  const t={...task(sections[2],'Salgados'),deadline:'2026-12-14T10:00',delivery:'2026-12-15T15:00',status:'Confirmado'};
  const x={...b,tasks:[t]};
  const changed=reschedule(x,{...x,date:'2026-12-15'});
  assert.equal(changed.tasks[0].delivery,t.delivery);
  assert.equal(changed.tasks[0].review,true);
  assert.equal(validate(changed,x),'');
  assert.notEqual(validate({...changed,tasks:[{...changed.tasks[0],delivery:'2026-12-15T16:00'}]},x),'');
  const copied=duplicate(x,'2026-12-23');
  assert.equal(copied.tasks[0].status,'A solicitar');
  assert.equal(copied.tasks[0].delivery,'');
  assert.equal(copied.tasks[0].deadline,'');
});
test('conflito somente com local e intervalos conhecidos sobrepostos',()=>{
  const x={...a,place:'Garagem',start:'08:30',end:'10:00'};
  assert.equal(conflict(x,{...b,place:'garagem',start:'09:00',end:'11:00'}),true);
  assert.equal(conflict(x,{...b,place:'garagem',start:'10:00',end:'11:00'}),false);
  assert.equal(conflict(x,{...b,place:'garagem'}),false);
});
