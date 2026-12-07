import type { Pending } from './service';
export type Group = 'acao' | 'conferencia' | 'tratadas';
export function group(row: Pending): Group {
  if (['rejeitada','confirmada'].includes(row.estado)) return 'tratadas';
  return row.estado === 'em conferência' || row.resultado === 'unico' ? 'conferencia' : 'acao';
}
export function status(row: Pending) {
  if (row.estado === 'rejeitada') return {label:'Rejeitada',next:'Nenhuma ação pendente.',tone:'neutral'};
  if (row.estado === 'confirmada') return {label:'Confirmada',next:'Consulta do registro.',tone:'neutral'};
  if(row.previewOnly&&row.conferida)return {label:'Conferida',next:'Aguarda liberação fiscal.',tone:'success'};
  if(row.previewOnly&&row.assistida&&row.resultado==='unico')return {label:'Empenho sugerido',next:'Confira o vínculo e os itens.',tone:'success'};
  if (row.resultado === 'unico') return {label:'Sugestão encontrada',next:'Confira os itens; cadastro ainda bloqueado.',tone:'success'};
  if (row.resultado === 'multiplos') return {label:'Mais de um empenho',next:'Compare os candidatos e registre a análise.',tone:'warning'};
  if (row.resultado === 'nenhum') return {label:'Sem empenho compatível',next:'Verifique as divergências e registre a análise.',tone:'warning'};
  return {label:'Revisão necessária',next:'Confira as evidências e registre a análise.',tone:'warning'};
}
export function matches(row: Pending, query: string) {
  const q=query.trim().toLocaleLowerCase('pt-BR');
  return !q || [row.numero,row.chave,row.emitente,row.fornecedor,...row.candidatos.map(c=>c.empenho)].some(v=>v?.toLocaleLowerCase('pt-BR').includes(q))
    || (!!q.replace(/\D/g,'') && /^[\d./-]+$/.test(q) && !!row.emitente?.includes(q.replace(/\D/g,'')));
}
export function decimal(value?: string, currency=false) {
  if (!value || !/^\d+(?:[.,]\d+)?$/.test(value)) return 'Não informado';
  const [whole,fraction='']=value.replace(',','.').split('.');
  const places=currency?fraction.replace(/0+$/,'').padEnd(2,'0'):fraction.replace(/0+$/,'');
  return (currency?'R$ ':'')+whole.replace(/\B(?=(\d{3})+(?!\d))/g,'.')+(places?','+places:'');
}
export function dateLabel(value?: string, time=false) {
  if (!value || !Number.isFinite(Date.parse(value))) return 'Não informada';
  if(!time&&/^\d{4}-\d{2}-\d{2}$/.test(value))return value.split('-').reverse().join('/');
  return new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',...(time?{timeStyle:'short' as const}:{}),timeZone:'America/Sao_Paulo'}).format(new Date(value));
}
export type Drafts = Record<string,{revision:number;value:string}>;
export function keepDrafts(drafts: Drafts, rows: Pending[]): Drafts {
  return Object.fromEntries(rows.flatMap(row=>drafts[row.chave]?.revision===row.revisao && group(row)!=='tratadas'?[[row.chave,drafts[row.chave]]]:[]));
}
