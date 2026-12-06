// Retrieve original NE bytes by record ID. This path is intentionally emulator-only.
import {createHash} from 'node:crypto';
import {FiscalFirestore,fiscalEmulator,requireFiscal} from './fiscalFirestore';
import {fiscalStorage} from './fiscalPdf';
export async function registeredEmpenhoPdf(db:FiscalFirestore,request:Request){
  requireFiscal(fiscalEmulator(),409,'Consulta de NE restrita à homologação.');
  const body=await request.json().catch(()=>null);
  requireFiscal(typeof body?.empenho==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(body.empenho),422,'Empenho inválido.');
  const row=await db.get(db.path('empenhos',body.empenho)),doc=row?.data.notaEmpenhoPdf,storage=doc?.storage;
  requireFiscal(row?.data.id===body.empenho&&doc&&storage?.provider==='google-drive'&&storage.status==='active'&&
    storage.workspaceId===db.scope.workspace&&/^[A-Za-z0-9_-]{1,200}$/.test(storage.objectKey)&&
    typeof storage.folderKey==='string'&&/^[a-f0-9]{64}$/.test(storage.sha256)&&
    Number.isSafeInteger(doc.size)&&doc.size>5&&doc.size<=500000,404,'PDF original da NE não localizado.');
  const provider=fiscalStorage(db,request),m=await provider.metadata(storage.objectKey);
  requireFiscal(m?.id===storage.objectKey&&m.mimeType==='application/pdf'&&m.trashed===false&&Number(m.size)===doc.size&&
    m.parents?.length===1&&m.parents[0]===storage.folderKey&&m.appProperties?.ownerApp==='EMPROVEX'&&
    m.appProperties.emprovexWorkspaceId===db.scope.workspace&&m.appProperties.emprovexDocumentType==='empenho'&&
    m.appProperties.emprovexEmpenhoId===body.empenho.toUpperCase()&&Array.isArray(m.permissions)&&m.permissions.length>0&&
    m.permissions.every((p:{type?:string})=>p.type==='user'),403,'PDF da NE fora do vínculo privado.');
  const source=await provider.bytes(storage.objectKey);
  requireFiscal(source.ok,404,'Original indisponível.');
  const bytes=Buffer.from(await source.arrayBuffer());
  requireFiscal(bytes.length===doc.size&&bytes.subarray(0,5).toString()==='%PDF-'&&createHash('sha256').update(bytes).digest('hex')===storage.sha256,409,'Integridade do original não confirmada.');
  return new Response(new Uint8Array(bytes),{headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Type':'application/pdf','Content-Disposition':'attachment; filename="nota-empenho.pdf"'}});
}
