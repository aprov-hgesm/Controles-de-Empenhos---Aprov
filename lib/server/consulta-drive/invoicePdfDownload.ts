import { createHash } from 'node:crypto';
import type { Invoice } from '../../types';
import { MAX_WORKSPACE_PDF_UPLOAD_BYTES } from '../../pdfSecurity';

type Scope = {workspace: string; ug: string};
type Dependencies = {
  authorize(request: Request): Promise<Scope>;
  readInvoice(scope: Scope, key: string): Promise<Invoice | null>;
  metadata(id: string): Promise<unknown>;
  bytes(id: string): Promise<Response>;
};
class Failure extends Error {readonly status:number; constructor(status:number,message:string){super(message);this.status=status;}}
function requireThat(condition: unknown,status:number,message:string): asserts condition {
  if(!condition)throw new Failure(status,message);
}
const noStore={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
const idPattern=/^[A-Za-z0-9_-]{1,200}$/;
export async function invoicePdfDownload(request:Request,deps:Dependencies):Promise<Response>{
  try {
    const scope=await deps.authorize(request);
    requireThat(/^[a-z0-9-]{2,48}$/.test(scope.workspace)&&/^\d{6}$/.test(scope.ug),403,'Acesso à UG negado.');
    const body=await request.json().catch(()=>null);
    requireThat(body&&typeof body.recordKey==='string'&&body.recordKey.length>0&&body.recordKey.length<=240&&!/[\/\\\x00-\x1f]/.test(body.recordKey),400,'Nota Fiscal inválida.');
    const invoice=await deps.readInvoice(scope,body.recordKey);
    requireThat(invoice&&(invoice.recordKey||invoice.id)===body.recordKey,404,'Nota Fiscal não localizada.');
    const doc=invoice.notaFiscalPdf, storage=doc?.storage;
    requireThat(doc&&storage?.provider==='google-drive'&&storage.status==='active'&&storage.workspaceId===scope.workspace&&
      doc.invoiceId===invoice.id&&doc.empenhoId===invoice.empenhoId&&idPattern.test(storage.objectKey)&&typeof storage.folderKey==='string'&&idPattern.test(storage.folderKey)&&
      typeof storage.sha256==='string'&&/^[a-f0-9]{64}$/.test(storage.sha256)&&Number.isSafeInteger(doc.size)&&doc.size>5&&doc.size<=MAX_WORKSPACE_PDF_UPLOAD_BYTES,
      404,'PDF indisponível ou sem vínculo de integridade.');
    const meta=await deps.metadata(storage.objectKey) as {id?:string;mimeType?:string;size?:string;trashed?:boolean;parents?:string[];appProperties?:Record<string,string>;permissions?:{type?:string}[]};
    requireThat(meta?.id===storage.objectKey&&meta.mimeType==='application/pdf'&&Number(meta.size)===doc.size&&meta.trashed===false&&
      meta.parents?.length===1&&meta.parents[0]===storage.folderKey&&meta.appProperties?.ownerApp==='EMPROVEX'&&
      meta.appProperties.emprovexWorkspaceId===scope.workspace&&meta.appProperties.emprovexDocumentType==='invoice'&&
      meta.appProperties.emprovexInvoiceId===invoice.id.trim().toUpperCase()&&meta.appProperties.emprovexEmpenhoId===invoice.empenhoId.trim().toUpperCase()&&
      Array.isArray(meta.permissions)&&meta.permissions.length>0&&meta.permissions.every(p=>p.type==='user'),
      403,'Documento fora do armazenamento privado autorizado.');
    const source=await deps.bytes(storage.objectKey);
    requireThat(source.ok&&source.body,503,'PDF temporariamente indisponível.');
    const reader=source.body.getReader(),chunks:Uint8Array[]=[];let length=0;
    try{for(;;){const {done,value}=await reader.read();if(done)break;length+=value.length;
      requireThat(length<=doc.size,409,'Tamanho do PDF divergente.');chunks.push(value);}}
    finally{await reader.cancel().catch(()=>undefined);reader.releaseLock();}
    const bytes=Buffer.concat(chunks);
    requireThat(length===doc.size&&bytes.subarray(0,5).toString()==='%PDF-'&&createHash('sha256').update(bytes).digest('hex')===storage.sha256,409,'Integridade do PDF não comprovada.');
    return new Response(new Uint8Array(bytes),{headers:{...noStore,'Content-Type':'application/pdf','Content-Disposition':'attachment; filename="nota-fiscal.pdf"'}});
  }catch(error){
    return Response.json({erro:error instanceof Failure?error.message:'Não foi possível acessar o PDF com segurança.'},{status:error instanceof Failure?error.status:503,headers:noStore});
  }
}
