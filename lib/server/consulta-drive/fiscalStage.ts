// Durable, idempotent PDF staging. File upload is outside the financial transaction.
import {createHash} from 'node:crypto';
import type {InvoicePdfDocument} from '../../types';
import {fiscalIdentity,fiscalKey} from '../../danfeIdentity';
import {normalizeSupplierCnpj} from '../../invoiceIdentity';
import {assertWorkspacePdfIsSafeForStorage} from '../../pdfSecurity';
import {FiscalFirestore,fiscalEmulator,requireFiscal} from './fiscalFirestore';
import {D4_DRIVE_ACCOUNT,D4_OWNER} from './d4ServiceIdentity.mjs';
import {gateData} from './fiscalReceipt';
import {verifyDefinitivePdf} from './fiscalPdf';
export async function stageFiscalPdf(db:FiscalFirestore,request:Request,form:FormData,serverReservation?:{existingPrivateFileId:string}):Promise<InvoicePdfDocument>{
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
    const check=await drive('https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(pinned)+'?fields=id,sha256Checksum,mimeType,size,trashed,parents,permissions(type,emailAddress,role),appProperties');
    requireFiscal(check.ok,503,'Reserva privada do PDF não está disponível.');
    const m=await check.json();
    requireFiscal(m.id===pinned&&m.sha256Checksum===hash&&m.mimeType==='application/pdf'&&Number(m.size)===bytes.length&&
      m.trashed===false&&m.parents?.length===1&&m.parents[0]===gate.invoicesFolderId&&Array.isArray(m.permissions)&&
      m.permissions.length===2&&m.permissions.every((permission:{type?:string;emailAddress?:string;role?:string})=>
        permission.type==='user'&&((permission.emailAddress===D4_OWNER&&permission.role==='owner')||(permission.emailAddress===D4_DRIVE_ACCOUNT&&permission.role==='writer'))) &&
      new Set(m.permissions.map((permission:{emailAddress:string})=>permission.emailAddress)).size===2&&
      (!m.appProperties?.ownerApp||(m.appProperties.ownerApp==='EMPROVEX'&&m.appProperties.emprovexWorkspaceId===db.scope.workspace&&
        m.appProperties.emprovexDocumentType==='invoice'&&m.appProperties.emprovexInvoiceId===identity.numero&&m.appProperties.emprovexEmpenhoId===empenho.toUpperCase())),409,'Arquivo reservado não é uma cópia privada do PDF autorizado.');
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
  await verifyDefinitivePdf(db,request,pdf);
  return pdf;
}
