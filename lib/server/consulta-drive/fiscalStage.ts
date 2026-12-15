import {pendingResetPath,packageResetPath,legacyPackageQueueId,discardedPackageMessage} from './pendingReset';
// Durable, idempotent PDF staging. File upload is outside the financial transaction.
import {createHash} from 'node:crypto';
import type {InvoicePdfDocument} from '../../types';
import {fiscalIdentity,fiscalKey} from '../../danfeIdentity';
import {normalizeSupplierCnpj} from '../../invoiceIdentity';
import {assertWorkspacePdfIsSafeForStorage} from '../../pdfSecurity';
import {FiscalFirestore,fiscalEmulator,requireFiscal} from './fiscalFirestore';
import {privatePdfAcl,proveFiscalParent} from './privateFiscalPdf';
import {extrairReferenciasNe} from '../../consulta-drive/conciliacao';
import {gateData} from './fiscalReceipt';
import {verifyDefinitivePdf} from './fiscalPdf';
export async function stageFiscalPdf(db:FiscalFirestore,request:Request,form:FormData,serverReservation?:{existingPrivateFileId:string;packageId?:string}):Promise<InvoicePdfDocument>{
  const identity=fiscalIdentity({emitente:String(form.get('emitente')||''),serie:String(form.get('serie')||''),numero:String(form.get('numero')||'')});
  const empenho=String(form.get('empenho')||''),file=form.get('pdf');
  requireFiscal(identity&&file instanceof File&&/^[A-Za-z0-9_-]{1,100}$/.test(empenho),422,'Informe identidade fiscal, empenho e PDF.');
  try{await assertWorkspacePdfIsSafeForStorage(file);}catch{requireFiscal(false,422,'PDF inválido ou acima do limite.');}
  const bytes=new Uint8Array(await file.arrayBuffer()),hash=createHash('sha256').update(bytes).digest('hex');
  const gatePath=db.path('settings','fiscalReceiptV2'),gate=gateData((await db.get(gatePath))?.data,db.scope.ug);
  const key=fiscalKey(identity),path=db.path('fiscalPdfStaging',hash);
  const emulator=fiscalEmulator();
  if(emulator)requireFiscal(bytes.length<=500000,422,'Fixture PDF acima do limite de armazenamento simulado.');
  const token=request.headers.get('x-emprovex-drive-token')||'';
  if(!emulator)requireFiscal(/^[A-Za-z0-9._~-]{10,4096}$/.test(token),401,'Reconecte o Drive do setor.');
  const drive=(url:string,init:RequestInit={})=>fetch(url,{...init,headers:{...init.headers,Authorization:'Bearer '+token},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(25000)});
  const pinned=serverReservation?.existingPrivateFileId;
  if(pinned){
    requireFiscal(!emulator&&/^[A-Za-z0-9_-]{1,100}$/.test(pinned),422,'Reserva do PDF real inválida.');
    const check=await drive('https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(pinned)+'?fields=id,name,sha256Checksum,mimeType,size,trashed,parents,permissions(type,emailAddress,role,deleted),appProperties');
    requireFiscal(check.ok,503,'Reserva privada do PDF não está disponível.');
    const m=await check.json();
    requireFiscal(m.id===pinned&&m.mimeType==='application/pdf'&&Number(m.size)===bytes.length&&m.trashed===false,409,'PDF definitivo: identidade, tipo, tamanho ou estado divergente.');
    await proveFiscalParent(drive,pinned,gate.invoicesFolderId,m);
    await privatePdfAcl(drive,pinned,m.permissions);
    // Drive may omit SHA-256. Verify the actual bytes before any metadata write,
    // rather than treating a missing optional projection as a different file.
    if(m.sha256Checksum!==undefined&&m.sha256Checksum!==null&&m.sha256Checksum!==''){
      requireFiscal(typeof m.sha256Checksum==='string'&&m.sha256Checksum.toLowerCase()===hash,409,'PDF definitivo: hash divergente.');
    }else{
      const media=await drive('https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(pinned)+'?alt=media');
      requireFiscal(media.ok&&media.body,503,'PDF definitivo: leitura indisponível.');
      const digest=createHash('sha256');let length=0;const reader=media.body.getReader();
      try{for(;;){const {done,value}=await reader.read();if(done)break;
        length+=value.length;requireFiscal(length<=bytes.length,409,'PDF definitivo: tamanho divergente.');digest.update(value);
      }}finally{await reader.cancel().catch(()=>undefined);reader.releaseLock();}
      requireFiscal(length===bytes.length&&digest.digest('hex')===hash,409,'PDF definitivo: hash divergente.');
    }
    const props=m.appProperties||{};
    const canonical=extrairReferenciasNe(empenho);
    const priorNe=extrairReferenciasNe(props.emprovexEmpenhoId);
    const sameNe=props.emprovexEmpenhoId===empenho.toUpperCase()||
      canonical.length===1&&priorNe.length===1&&canonical[0]===priorNe[0]&&
      /^20\d{2}\s*NE\s*\d{1,6}$/i.test(String(props.emprovexEmpenhoId).trim());
    requireFiscal(!props.ownerApp||(props.ownerApp==='EMPROVEX'&&props.emprovexWorkspaceId===db.scope.workspace&&
      props.emprovexDocumentType==='invoice'&&props.emprovexInvoiceId===identity.numero&&sameNe),409,'PDF definitivo: vínculo documental anterior divergente.');
  }
  const existing=await db.get(path);
  let proposed=pinned||existing?.data.objectKey||'';
  if(!proposed){
    if(emulator)proposed='fiscal-'+hash;
    else{
      const res=await drive('https://www.googleapis.com/drive/v3/files/generateIds?count=1&space=drive&type=files');
      requireFiscal(res.ok,503,'Não foi possível reservar o PDF no Drive.');
      proposed=(await res.json()).ids?.[0];
    }
  }
  requireFiscal(typeof proposed==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(proposed),503,'Reserva documental inválida.');
  const reserve=async()=>db.transaction(async tx=>{
    const [g,old,emp]=await tx.getMany([gatePath,path,db.path('empenhos',empenho)]);
    if(serverReservation?.packageId){const [discarded,legacy]=await tx.getMany([packageResetPath(db,serverReservation.packageId),pendingResetPath(db,legacyPackageQueueId(serverReservation.packageId))]);requireFiscal(!discarded&&legacy?.data.legacyPackageDiscard!==true,409,discardedPackageMessage);}
    const current=gateData(g?.data,db.scope.ug);
    requireFiscal(current.invoicesFolderId===gate.invoicesFolderId&&normalizeSupplierCnpj(emp?.data.supplierCnpj)===identity.emitente,409,'Fornecedor, pasta ou configuração alterados.');
    if(old){
      requireFiscal(old.data.recordKey===key&&old.data.empenho===empenho&&old.data.ug===db.scope.ug&&old.data.folderKey===gate.invoicesFolderId&&(!pinned||old.data.objectKey===pinned),409,'PDF já reservado para outra identidade ou vínculo. Revisar.');
      return String(old.data.objectKey);
    }
    tx.put(path,{recordKey:key,empenho,ug:db.scope.ug,folderKey:gate.invoicesFolderId,objectKey:proposed,hash,size:bytes.length});
    return proposed;
  });
  let objectKey:string;
  try{objectKey=await reserve();}catch(e){const winner=await db.get(path);if(!winner)throw e;objectKey=await reserve();}
  const meta={id:objectKey,name:file.name.replace(/[\x00-\x1f\x7f/\\]/g,'-').slice(0,180)||'danfe.pdf',mimeType:'application/pdf',
    parents:[gate.invoicesFolderId],appProperties:{ownerApp:'EMPROVEX',emprovexWorkspaceId:db.scope.workspace,emprovexDocumentType:'invoice',emprovexInvoiceId:identity.numero,emprovexEmpenhoId:empenho.toUpperCase()}};
  const pdf:InvoicePdfDocument={id:hash,pathname:'google-drive/'+db.scope.workspace+'/notas-fiscais/'+empenho+'/'+identity.numero+'/'+objectKey,originalName:meta.name,contentType:'application/pdf',
    size:bytes.length,uploadedAt:new Date().toISOString(),uploadedBy:db.scope.uid,empenhoId:empenho,invoiceId:identity.numero,
    storage:{provider:'google-drive',status:'active',objectKey,folderKey:gate.invoicesFolderId,workspaceId:db.scope.workspace,sha256:hash}};
  if(emulator){
    const object=db.path('fiscalTestPdf',objectKey);
    try{await db.transaction(async tx=>{
      const [old]=await tx.getMany([object]);
      if(!old)tx.put(object,{metadata:{...meta,size:String(bytes.length),trashed:false,permissions:[{type:'user'}]},base64:Buffer.from(bytes).toString('base64')});
    });}catch(e){if(!await db.get(object))throw e;}
  }else if(pinned){
    const result=await drive('https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(pinned)+'?fields=id',{
      method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({appProperties:meta.appProperties})
    });
    requireFiscal(result.ok&&(await result.json()).id===pinned,503,'Não foi possível vincular o PDF final.');
  }else{
    const current=await drive('https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(objectKey)+'?fields=id');
    if(current.status===404){
      const boundary='prisma_'+hash.slice(0,32);
      const body=new Blob(['--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+JSON.stringify(meta)+'\r\n--'+boundary+'\r\nContent-Type: application/pdf\r\n\r\n',new Uint8Array(bytes),'\r\n--'+boundary+'--']);
      const upload=await drive('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id',{method:'POST',headers:{'Content-Type':'multipart/related; boundary='+boundary},body});
      requireFiscal(upload.ok||upload.status===409,503,'Não foi possível gravar o PDF privado.');
    }else requireFiscal(current.ok,503,'PDF reservado indisponível.');
  }
  await verifyDefinitivePdf(db,request,pdf,!!pinned);
  return pdf;
}
