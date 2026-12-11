import firebaseConfig from '@/firebase-applet-config.json';
import { resolveBillingPortalSession, extractBearer, BillingPortalFailure } from '@/lib/server/billingPortalIdentity';
import { invoicePdfDownload } from '@/lib/server/consulta-drive/invoicePdfDownload';
import type { Invoice } from '@/lib/types';
import {fiscalAccess,fiscalResponse} from '@/lib/server/consulta-drive/fiscalAccess';
import {fiscalEmulator,requireFiscal} from '@/lib/server/consulta-drive/fiscalFirestore';
import {registeredFiscalPdf} from '@/lib/server/consulta-drive/fiscalPdf';
import {openD4Session} from '@/lib/server/consulta-drive/d4Runtime';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const root='https://firestore.googleapis.com/v1/projects/'+encodeURIComponent(firebaseConfig.projectId)+'/databases/'+encodeURIComponent(firebaseConfig.firestoreDatabaseId)+'/documents/';
function decode(value:any):any {
  if(!value||typeof value!=='object')return undefined;
  if('stringValue' in value)return value.stringValue;
  if('integerValue' in value)return Number(value.integerValue);
  if('doubleValue' in value)return Number(value.doubleValue);
  if('booleanValue' in value)return value.booleanValue;
  if('nullValue' in value)return null;
  if('mapValue' in value)return fields(value.mapValue.fields||{});
  if('arrayValue' in value)return (value.arrayValue.values||[]).map(decode);
}
function fields(input:Record<string,unknown>):Record<string,any>{return Object.fromEntries(Object.entries(input).map(([k,v])=>[k,decode(v)]));}
export async function POST(request:Request){
  try{
    // Local tests must never fall through to a real Firebase/Google endpoint.
    const body=await request.clone().json().catch(()=>null);
    if(fiscalEmulator()||typeof body?.recordKey==='string'&&/^nf_[0-9A-Z]{14}_\d{1,3}_\d{1,9}$/.test(body.recordKey)){
      try{
        const db=await fiscalAccess(request);
        const invoice=typeof body?.recordKey==='string'&&/^nf_[0-9A-Z]{14}_\d{1,3}_\d{1,9}$/.test(body.recordKey)?
          (await db.get(db.path('invoices',body.recordKey)))?.data as Invoice|undefined:undefined;
        if(!fiscalEmulator()&&invoice?.fiscalUg===db.scope.ug&&invoice?.fiscalDriveService===true){
          const storage=invoice.notaFiscalPdf?.storage;
          requireFiscal(storage?.sha256&&/^[a-f0-9]{64}$/.test(storage.sha256),404,'Reserva privada indisponível.');
          const lock=await db.get(db.path('fiscalPdfLocks',storage.sha256));
          const stage=await db.get(db.path('fiscalPdfStaging',storage.sha256));
          requireFiscal(lock?.data.ug===db.scope.ug&&lock.data.recordKey===body.recordKey&&
            stage?.data.ug===db.scope.ug&&stage.data.recordKey===body.recordKey&&stage.data.empenho===invoice.empenhoId&&
            stage.data.objectKey===storage.objectKey&&stage.data.folderKey===storage.folderKey,403,'Reserva privada divergente.');
          const {token}=await openD4Session();
          const serverRequest=new Request(request.url,{method:'POST',headers:{'x-emprovex-drive-token':token},body:JSON.stringify({recordKey:body.recordKey})});
          return await registeredFiscalPdf(db,serverRequest,invoice);
        }
        return await registeredFiscalPdf(db,request,invoice);
      }
      catch(e){return fiscalResponse(e);}
    }
    const session=await resolveBillingPortalSession(request);
    const token=extractBearer(request);
    const driveToken=request.headers.get('x-emprovex-drive-token')||'';
    if(!/^[A-Za-z0-9._~-]{10,4096}$/.test(driveToken))return Response.json({erro:'Reconecte o Drive do setor.'},{status:401,headers:{'Cache-Control':'private, no-store'}});
    const drive=(id:string,query:string)=>fetch('https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(id)+'?'+query,{headers:{Authorization:'Bearer '+driveToken},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)});
    return invoicePdfDownload(request,{
      authorize:async()=>({workspace:session.workspace.id,ug:session.workspace.ug||''}),
      async readInvoice(scope,key){
        const url=root+'workspaces/'+encodeURIComponent(scope.workspace)+'/invoices/'+encodeURIComponent(key);
        const response=await fetch(url,{headers:{Authorization:'Bearer '+token},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)});
        if(response.status===404||response.status===403)return null;
        if(!response.ok)throw Error('Consulta indisponível');
        const payload=await response.json();
        if(!payload.fields||!String(payload.name).endsWith('/workspaces/'+scope.workspace+'/invoices/'+key))return null;
        return fields(payload.fields) as Invoice;
      },
      async metadata(id){const res=await drive(id,'fields=id,mimeType,size,trashed,parents,appProperties,permissions(type)');if(!res.ok)throw Error('Metadados indisponíveis');return res.json();},
      bytes:id=>drive(id,'alt=media')
    });
  }catch(e){return Response.json({erro:'Acesso ao PDF não autorizado ou indisponível.'},{status:e instanceof BillingPortalFailure?e.status:503,headers:{'Cache-Control':'private, no-store'}});}
}
