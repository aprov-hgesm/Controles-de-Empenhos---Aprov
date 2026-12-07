'use client';
import type {User} from 'firebase/auth';
import type {Empenho,Invoice} from './types';
import {getWorkspaceDriveRuntime} from './workspaceDriveRuntime';
import {fiscalIdentity} from './danfeIdentity';
export type ManualFiscalFields={emitente:string;serie:string;destinatario:string;total:string;reviewed:boolean};
export async function confirmManualFiscal(user:User,workspace:string,emp:Empenho|undefined,number:string,date:string,quantities:Record<string,number>,fiscal:ManualFiscalFields|undefined,file:File|null|undefined):Promise<{state:string;invoice:Invoice;empenho?:Empenho}>{
  const id=fiscalIdentity({emitente:fiscal?.emitente,serie:fiscal?.serie,numero:number});
  if(!emp||!id||!fiscal?.reviewed||!file)throw Error('Informe CNPJ do emitente, série, destinatário e total; confira e anexe o DANFE em PDF.');
  const metadata={...id,destinatario:fiscal.destinatario,data:date,total:fiscal.total.replace(',','.'),seriesVerified:true,reviewed:true,
    itens:emp.items.filter(i=>(quantities[i.id]||0)>0).map(i=>({itemId:i.id,description:i.name,unit:i.unit,quantity:String(quantities[i.id]),price:String(i.unitPrice)}))};
  if(!metadata.itens.length)throw Error('Informe ao menos um item.');
  const runtime=getWorkspaceDriveRuntime();
  if(runtime&&runtime.session.workspaceId!==workspace)throw Error('Drive de outra UG.');
  const headers={Authorization:'Bearer '+await user.getIdToken(),...(runtime?{'X-Emprovex-Drive-Token':runtime.session.accessToken}:{})};
  const form=new FormData();form.set('pdf',file);form.set('emitente',id.emitente);form.set('serie',id.serie);form.set('numero',id.numero);form.set('empenho',emp.id);
  const prepared=await fetch('/api/notas-fiscais/preparar-pdf',{method:'POST',headers,body:form});
  const resultPdf=await prepared.json();if(!prepared.ok)throw Error(resultPdf.erro||'Não foi possível preparar PDF.');
  const pdf=resultPdf.pdf;
  // The pilot requires a verified durable PDF before financial commit. The ordinary legacy flow still attaches asynchronously.
  // Never delete an upload on uncertain commit response: it may already be referenced by a registered invoice.
  const response=await fetch('/api/notas-fiscais/confirmar',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({channel:'manual',empenho:emp.id,empenhoRevision:emp.revision??0,metadata,pdf})});
  const result=await response.json();if(!response.ok)throw Error(result.erro||'Confirmação bloqueada.');
  return result;
}
