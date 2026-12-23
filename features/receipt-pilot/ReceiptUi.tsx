import type { ReactNode } from 'react';
import { CheckCircle2, Clock, ShieldCheck, AlertTriangle, type LucideIcon } from 'lucide-react';

export const receiptButton='inline-flex cursor-pointer disabled:cursor-not-allowed min-h-11 items-center justify-center gap-2 rounded-xl bg-[#00288e] px-4 py-2.5 text-sm font-bold text-white shadow-sm transition-colors hover:bg-blue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-50';
export const receiptSecondary='inline-flex cursor-pointer disabled:cursor-not-allowed min-h-10 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-[#00288e] hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-50';
export const receiptField='w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600';
export const receiptPanel='min-w-0 rounded-2xl border border-slate-200/90 bg-white p-4 text-slate-900 shadow-sm space-y-4 sm:p-5';
export const receiptHero='overflow-hidden rounded-2xl bg-gradient-to-br from-[#071b39] via-[#00288e] to-[#174ea6] p-5 text-white shadow-lg sm:p-7';
export const archiveReceived=(status?:string)=>['archived','pending-review','validated'].includes(status||'');
export function Badge({children,tone='pending'}:{children:ReactNode;tone?:'success'|'pending'|'danger'|'neutral'}){
 const Icon=tone==='success'?CheckCircle2:tone==='danger'?AlertTriangle:tone==='neutral'?ShieldCheck:Clock;
 const style=tone==='success'?'bg-emerald-50 text-emerald-800 border-emerald-200':tone==='danger'?'bg-red-50 text-red-800 border-red-200':tone==='neutral'?'bg-slate-100 text-slate-700 border-slate-200':'bg-amber-50 text-amber-800 border-amber-200';
 return <span className={'inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold '+style}><Icon aria-hidden size={14} className="shrink-0"/>{children}</span>;
}
export function Metric({label,value,icon:Icon}:{label:string;value:number;icon:LucideIcon}){
 return <div className="min-w-0 rounded-xl border border-white/15 bg-white/10 p-3 sm:p-4"><Icon size={19} aria-hidden className="text-blue-200"/><p className="mt-2 text-2xl font-black tabular-nums text-white sm:text-3xl">{value}</p><p className="mt-0.5 text-xs font-medium leading-snug text-blue-100">{label}</p></div>;
}
export function SectionTitle({eyebrow,title,description}:{eyebrow?:string;title:string;description?:string}){
 return <div>{eyebrow&&<p className="text-[10px] font-bold uppercase tracking-widest text-slate-500">{eyebrow}</p>}<h2 className="mt-1 text-xl font-black tracking-tight text-[#0b1c30]">{title}</h2>{description&&<p className="mt-1 text-sm text-slate-600">{description}</p>}</div>;
}
export function GovStatus({status}:{status?:string}){
 return <Badge tone={archiveReceived(status)?'success':'pending'}>{status==='validated'?'Gov.br validado (conferência anterior)':archiveReceived(status)?'Declaração assinada arquivada':'Declaração Gov.br pendente'}</Badge>;
}
