'use client';
import {useState} from 'react';
import {CheckCircle2,Clock,Download,Eye,Loader2,AlertTriangle,FileCheck2} from 'lucide-react';
import type {User} from 'firebase/auth';
import type {Invoice} from '../../lib/types';
import {getInvoiceRecordKey} from '../../lib/invoiceIdentity';

export type InvoiceReceiptEntry={invoiceId:string;batchId:string;termId:string;synthetic:boolean;linksIssued:boolean;signatureFlow?:'gov-direct'|'google-link';signed:number;totalMembers:number;pdfReady:boolean;govArchived:number;allSigned:boolean;allConfirmed:boolean;hasException:boolean;lastSignedAt:number;allDeclarations:boolean};
type Action='signed-view'|'signed-download';
const primary='inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#00288e] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#001e6a] active:scale-95 cursor-pointer transition disabled:opacity-50 disabled:cursor-not-allowed';
const secondary='inline-flex items-center justify-center gap-1.5 rounded-xl border border-blue-100 bg-white px-3 py-2.5 text-xs font-bold text-[#00288e] hover:bg-blue-100 active:scale-95 cursor-pointer transition disabled:opacity-50 disabled:cursor-not-allowed';
export function InvoiceReceiptCard({invoice,receipt,user,onNotify,onRefresh}:{invoice:Invoice;receipt:InvoiceReceiptEntry;user:User|null;onNotify:(message:string,type?:'success'|'error'|'info')=>void;onRefresh?:()=>void}){
 const [busy,setBusy]=useState<Action|null>(null);
 const run=async(action:Action)=>{
  if(busy||!user)return;
  const target=action==='signed-view'?window.open('about:blank','_blank'):null;
  if(target){target.opener=null;target.document.write('<!doctype html><html lang="pt-BR"><body style="font-family:Arial,sans-serif;display:grid;place-items:center;height:100vh;margin:0;background:#f8fafc;color:#0b1c30"><p>Atualizando o consolidado com as assinaturas registradas…</p></body></html>');}
  setBusy(action);
  try{
   const {requestPilot}=await import('./client');
   const blob:Blob=await requestPilot(user,{action:'invoice-current-pdf',invoiceId:getInvoiceRecordKey(invoice)},true,false,60000);
   const url=URL.createObjectURL(blob);
   if(target&&!target.closed)target.location.replace(url);
   else{const a=document.createElement('a');a.href=url;a.download=(receipt.synthetic?'HOMOLOGACAO_':'')+'Consolidado_NF_'+invoice.id+'.pdf';a.click();}
   window.setTimeout(()=>URL.revokeObjectURL(url),120000);onRefresh?.();
  }catch(e){target?.close();onNotify(e instanceof Error?e.message:'PDF indisponível.','error');onRefresh?.();}
  finally{setBusy(null);}
 };
 const complete=receipt.allSigned&&receipt.allConfirmed&&(receipt.synthetic||receipt.allDeclarations);
 const status=receipt.hasException?'Atenção: ressalva ou devolução':complete?(receipt.synthetic?'Homologação completa':'Comissão completa'):receipt.linksIssued?'Aguardando assinaturas':receipt.signatureFlow==='gov-direct'?'Remessa preparada · declarações pendentes':'Remessa preparada · links pendentes';
 const icon=(action:Action,Icon:typeof Eye)=>busy===action?<Loader2 className="h-4 w-4 animate-spin"/>:<Icon className="h-4 w-4"/>;
 return <section data-testid="nf-remessa-signatures" className="mt-2 rounded-2xl border border-blue-100 bg-blue-50/60 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
  <div className="min-w-0 space-y-1">
   <div className="flex items-center flex-wrap gap-2"><FileCheck2 className="h-4 w-4 text-[#00288e]"/><h4 className="text-xs font-black text-[#001453] uppercase tracking-wider">Consolidado com assinaturas</h4><span className={'inline-flex items-center gap-1 text-xs font-bold px-2 py-1 rounded-md '+(complete?'bg-emerald-50 text-emerald-800':receipt.hasException?'bg-rose-50 text-rose-800':'bg-amber-50 text-amber-900')}>{complete?<CheckCircle2 className="h-3.5 w-3.5"/>:receipt.hasException?<AlertTriangle className="h-3.5 w-3.5"/>:<Clock className="h-3.5 w-3.5"/>}{status}</span></div>
   <p className="text-sm font-bold text-[#0b1c30] tabular-nums" aria-label="Progresso da assinatura">{receipt.signed}/{receipt.totalMembers} assinaturas · {receipt.govArchived}/{receipt.totalMembers} declarações Gov.br recebidas</p>
   <p className="text-[11px] text-slate-600">{receipt.pdfReady?'PDF atualizado com as assinaturas registradas.':'A próxima abertura atualiza o PDF automaticamente.'} {receipt.lastSignedAt>0?'Última assinatura: '+new Date(receipt.lastSignedAt).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'}):''}</p>
   {receipt.synthetic&&<p className="text-[11px] font-semibold text-amber-800">Somente homologação. Não utilizar para liquidação/SPED.</p>}
   {!receipt.synthetic&&!receipt.allDeclarations&&<p className="text-[11px] font-semibold text-amber-800">Confirmações Gov.br pendentes. Não encaminhar como concluído.</p>}
  </div>
  <div className="flex flex-wrap gap-1.5 shrink-0"><button className={secondary} disabled={busy!==null} onClick={()=>void run('signed-view')}>{icon('signed-view',Eye)} Visualizar</button><button className={primary} disabled={busy!==null} onClick={()=>void run('signed-download')}>{icon('signed-download',Download)} {complete?'Baixar consolidado assinado':receipt.synthetic?'Baixar consolidado de teste':'Baixar via atual'}</button></div>
 </section>;
}
