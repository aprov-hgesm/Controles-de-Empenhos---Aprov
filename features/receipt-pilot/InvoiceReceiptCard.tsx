'use client';
import {useState} from 'react';
import {CheckCircle2,Clock,Download,Eye,FileCheck2,Loader2,MoreHorizontal,Printer,RefreshCw,AlertTriangle} from 'lucide-react';
import type {User} from 'firebase/auth';
import type {Invoice} from '../../lib/types';
import {getInvoiceRecordKey} from '../../lib/invoiceIdentity';

export type InvoiceReceiptEntry={invoiceId:string;batchId:string;termId:string;synthetic:boolean;signed:number;totalMembers:number;pdfReady:boolean;govArchived:number;allSigned:boolean;allConfirmed:boolean;hasException:boolean;lastSignedAt:number;allDeclarations:boolean};
type LegacyAction='generate'|'view'|'print'|'download';
type Action=LegacyAction|'signed-view'|'signed-download';
const primary='inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#00288e] px-3 py-2 text-xs font-bold text-white hover:bg-[#001e6a] active:scale-95 cursor-pointer transition disabled:opacity-50 disabled:cursor-not-allowed';
const secondary='inline-flex items-center justify-center gap-1.5 rounded-xl border border-blue-100 bg-blue-50 px-3 py-2 text-xs font-bold text-[#00288e] hover:bg-blue-100 active:scale-95 cursor-pointer transition disabled:opacity-50 disabled:cursor-not-allowed';
export function InvoiceReceiptCard({invoice,receipt,user,onAction,onNotify,onRefresh}:{invoice:Invoice;receipt?:InvoiceReceiptEntry;user:User|null;onAction:(invoice:Invoice,action:LegacyAction)=>Promise<void>|void;onNotify:(message:string,type?:'success'|'error'|'info')=>void;onRefresh?:()=>void}){
 const [busy,setBusy]=useState<Action|null>(null);
 const [menu,setMenu]=useState(false);
 const run=async(action:Action)=>{
  if(busy)return;
  const signed=action==='signed-view'||action==='signed-download';
  if(signed&&(!receipt||!user))return;
  if(!signed&&receipt){onNotify('A remessa está ativa. Encerre ou substitua a remessa para gerar outro termo.','info');return;}
  let input=invoice;
  if(action==='generate'&&invoice.termoNumero){
   if(!window.confirm('Gerar novamente o TR nº '+invoice.termoNumero+'? A numeração será mantida, mas a data e a comissão podem mudar.'))return;
   input={...invoice,termoEmissaoDate:new Date().toISOString()};
  }
  // Open during the actual gesture, before the network generation/refresh.
  const target=action==='signed-view'?window.open('about:blank','_blank'):null;
  if(target){target.opener=null;target.document.write('<!doctype html><html lang="pt-BR"><body style="font-family:Arial,sans-serif;display:grid;place-items:center;height:100vh;margin:0;background:#f8fafc;color:#0b1c30"><p>Atualizando o PDF com as assinaturas registradas…</p></body></html>');}
  setBusy(action);setMenu(false);
  try{
   if(signed){
    const {requestPilot}=await import('./client');
    const blob:Blob=await requestPilot(user!,{action:'invoice-current-pdf',invoiceId:getInvoiceRecordKey(invoice)},true,false,60000);
    const url=URL.createObjectURL(blob);
    if(target&&!target.closed)target.location.replace(url);
    else{const a=document.createElement('a');a.href=url;a.download=(receipt?.synthetic?'HOMOLOGACAO_':'')+'Consolidado_NF_'+invoice.id+'.pdf';a.click();}
    window.setTimeout(()=>URL.revokeObjectURL(url),120000);onRefresh?.();
   }else await onAction(input,action as LegacyAction);
  }catch(e){target?.close();onNotify(e instanceof Error?e.message:'PDF indisponível.','error');onRefresh?.();}
  finally{setBusy(null);}
 };
 const trLabel=invoice.termoNumero?'TR nº '+invoice.termoNumero+(invoice.termoEmissaoDate?' · '+new Date(invoice.termoEmissaoDate).toLocaleDateString('pt-BR'):''):'Termo ainda não emitido';
 const complete=!!receipt&&receipt.allSigned&&receipt.allConfirmed;
 const status=receipt?.hasException?'Atenção: ressalva ou devolução':complete?(receipt?.synthetic?'Homologação completa':'Comissão completa'):receipt?'Aguardando assinaturas':'Via tradicional';
 const icon=(action:Action,Icon:typeof Eye)=>busy===action?<Loader2 className="h-4 w-4 animate-spin"/>:<Icon className="h-4 w-4"/>;
 return <section data-testid={receipt?'nf-remessa-signatures':'nf-termo-compact'} className="rounded-2xl border border-slate-200 bg-white/90 p-4 shadow-sm space-y-3">
  <div className="flex items-start gap-2.5"><div className="h-9 w-9 shrink-0 rounded-xl bg-blue-50 inline-flex items-center justify-center text-[#00288e]"><FileCheck2 className="h-5 w-5"/></div><div className="min-w-0 flex-1"><h4 className="text-sm font-black text-[#0b1c30]">Termo de Recebimento</h4><p className="text-xs text-slate-500 font-medium mt-0.5">{trLabel}</p></div></div>
  {receipt?<div className="space-y-2">
   <div className="flex flex-wrap items-center gap-2 justify-between"><span className={'inline-flex items-center gap-1 text-xs font-bold px-2 py-1 rounded-md '+(complete?'bg-emerald-50 text-emerald-800':receipt.hasException?'bg-rose-50 text-rose-800':'bg-amber-50 text-amber-900')}>{complete?<CheckCircle2 className="h-3.5 w-3.5"/>:receipt.hasException?<AlertTriangle className="h-3.5 w-3.5"/>:<Clock className="h-3.5 w-3.5"/>}{status}</span><span className="text-xs font-bold tabular-nums text-slate-600">{receipt.signed}/{receipt.totalMembers} assinaturas</span></div>
   <div role="progressbar" aria-label="Assinaturas da comissão" aria-valuenow={receipt.signed} aria-valuemax={Math.max(receipt.totalMembers,1)} aria-valuemin={0} className="h-1.5 rounded-full bg-slate-100 overflow-hidden"><div className={'h-full rounded-full transition-all '+(complete?'bg-emerald-500':'bg-[#00288e]')} style={{width:100*receipt.signed/Math.max(receipt.totalMembers,1)+'%'}}/></div>
   <p className="text-[11px] font-medium text-slate-600">{receipt.pdfReady?'PDF atualizado com as assinaturas registradas.':'A próxima abertura atualiza o PDF automaticamente.'} {receipt.govArchived}/{receipt.totalMembers} declarações Gov.br recebidas.</p>{receipt.lastSignedAt>0&&<p className="text-[11px] text-slate-500">Última assinatura: {new Date(receipt.lastSignedAt).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})}</p>}
   {receipt.synthetic&&<p className="text-[11px] font-semibold text-amber-800">Somente homologação. Não utilizar para liquidação/SPED.</p>}
   {!receipt.synthetic&&!receipt.allDeclarations&&<p className="text-[11px] font-semibold text-amber-800">Confirmações Gov.br pendentes. Não encaminhar como concluído.</p>}
   <div className="flex flex-wrap gap-1.5"><button className={secondary} disabled={busy!==null||!receipt.synthetic} onClick={()=>void run('signed-view')}>{icon('signed-view',Eye)} Visualizar</button><button className={primary} disabled={busy!==null||!receipt.synthetic} onClick={()=>void run('signed-download')}>{icon('signed-download',Download)} Baixar PDF</button></div>
   <p className="text-[11px] text-slate-500">Consolidado da NF com o termo. Via tradicional indisponível enquanto a remessa estiver ativa.</p>
  </div>:<div className="flex flex-wrap items-center gap-1.5">
   {!invoice.termoNumero?<button className={primary} disabled={busy!==null} onClick={()=>void run('generate')}>{icon('generate',FileCheck2)} Gerar termo</button>:<><button className={secondary} disabled={busy!==null} onClick={()=>void run('view')}>{icon('view',Eye)} Visualizar</button><button className={primary} disabled={busy!==null} onClick={()=>void run('download')}>{icon('download',Download)} Baixar</button></>}
   <button aria-label="Mais ações do termo" aria-expanded={menu} className="rounded-xl border border-slate-200 p-2 text-slate-600 cursor-pointer hover:bg-slate-100 active:scale-95 transition" disabled={busy!==null} onClick={()=>setMenu(v=>!v)}><MoreHorizontal className="h-4 w-4"/></button>
   {menu&&<div className="flex flex-wrap w-full gap-1.5 pt-1">{invoice.termoNumero&&<button className={secondary} disabled={busy!==null} onClick={()=>void run('generate')}>{icon('generate',RefreshCw)} Gerar novamente</button>}<button className={secondary} disabled={busy!==null} onClick={()=>void run('print')}>{icon('print',Printer)} Imprimir</button>{!invoice.termoNumero&&<><button className={secondary} disabled={busy!==null} onClick={()=>void run('view')}>{icon('view',Eye)} Visualizar</button><button className={secondary} disabled={busy!==null} onClick={()=>void run('download')}>{icon('download',Download)} Baixar</button></>}</div>}
  </div>}
 </section>;
}
