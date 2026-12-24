// Display only: do not mutate persisted designation order or infer a past
// commission is current when the active reference month has no designation.
export function referenceMonth(now=new Date()){
 const parts=new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit'}).formatToParts(now);
 const y=parts.find(p=>p.type==='year')?.value;
 const m=parts.find(p=>p.type==='month')?.value;
 return y+'-'+m;
}
export function groupCommissionDesignations(commissions,month){
 const sorted=[...commissions].sort((a,b)=>String(b.mesReferencia).localeCompare(String(a.mesReferencia))||String(b.boletimData).localeCompare(String(a.boletimData))||String(a.id).localeCompare(String(b.id)));
 return {current:sorted.filter(c=>c.mesReferencia===month),upcoming:sorted.filter(c=>c.mesReferencia>month),history:sorted.filter(c=>!(c.mesReferencia>=month))};
}
export function nextUnregisteredMonth(commissions,current){
 const existing=new Set(commissions.map(c=>c.mesReferencia));
 let [year,month]=current.split('-').map(Number);
 let value=current;
 while(existing.has(value)){if(++month===13){year++;month=1;}value=String(year)+'-'+String(month).padStart(2,'0');}
 return value;
}
