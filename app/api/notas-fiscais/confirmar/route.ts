import { fiscalAccess,fiscalEnabled,fiscalResponse } from '@/lib/server/consulta-drive/fiscalAccess';
import { confirmFiscalReceipt } from '@/lib/server/consulta-drive/fiscalReceipt';
import { verifyDefinitivePdf } from '@/lib/server/consulta-drive/fiscalPdf';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function POST(request:Request){
  try{
    if(!fiscalEnabled())return Response.json({erro:'Confirmação fiscal bloqueada.'},{status:409,headers:{'Cache-Control':'private, no-store'}});
    const db=await fiscalAccess(request);
    const input=await request.json().catch(()=>null);
    const result=await confirmFiscalReceipt(db,input,(pdf)=>verifyDefinitivePdf(db,request,pdf));
    return Response.json(result,{headers:{'Cache-Control':'private, no-store'}});
  }catch(error){return fiscalResponse(error);}
}
